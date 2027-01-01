import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../shared/database';
import {
  blogBlockSchema,
  type BlogBlock,
  type BlogCategory,
  type BlogCategoryCreateInput,
  type BlogCategoryUpdateInput,
  type BlogPost,
  type BlogPostCreateInput,
  type BlogPostUpdateInput,
  type BlogQuery,
  type BlogStatus,
  type BlogTag,
  type BlogTagCreateInput,
  type BlogTagUpdateInput,
} from '../contract';

interface BlogPostRow {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  body_json: string;
  status: BlogStatus;
  seo_title: string | null;
  seo_description: string | null;
  author_id: string;
  cover_media_id: string | null;
  cover_alt_text: string | null;
  sticky: number;
  revision: number;
  published_at: number | null;
  created_at: number;
  updated_at: number;
}

const POST_COLUMNS =
  'p.id, p.slug, p.title, p.excerpt, p.body_json, p.status, p.seo_title, p.seo_description, p.author_id, p.cover_media_id, p.sticky, cover.alt_text AS cover_alt_text, p.revision, p.published_at, p.created_at, p.updated_at';
const POST_FROM = `FROM blog_posts p LEFT JOIN media_items cover ON cover.id = p.cover_media_id`;

function blocksFrom(value: string): BlogBlock[] {
  try {
    const parsed = blogBlockSchema.array().safeParse(JSON.parse(value) as unknown);
    return parsed.success ? parsed.data : [];
  } catch {
    // Corrupt stored body must not make the public feed unreadable.
    return [];
  }
}

function fromRow(row: BlogPostRow): BlogPost {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    body: blocksFrom(row.body_json),
    status: row.status,
    seoTitle: row.seo_title,
    seoDescription: row.seo_description,
    authorId: row.author_id,
    authorName: null,
    coverMediaId: row.cover_media_id,
    coverUrl: row.cover_media_id ? `/api/media/${row.cover_media_id}/medium` : null,
    coverAlt: row.cover_media_id ? row.cover_alt_text : null,
    sticky: row.sticky === 1,
    categories: [],
    tags: [],
    revision: row.revision,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

interface TaxonomyRefRow {
  post_id: string;
  id: string;
  name: string;
  slug: string;
}

/** Attaches each post's categories/tags; starter-scale link tables are scanned whole and filtered in memory. */
function withTaxonomies(posts: BlogPost[]): BlogPost[] {
  if (posts.length === 0) return posts;
  const wanted = new Set(posts.map((post) => post.id));
  const categories = new Map<string, BlogPost['categories']>();
  const tags = new Map<string, BlogPost['tags']>();
  const categoryRows = getDatabase()
    .prepare(
      'SELECT pc.post_id AS post_id, c.id AS id, c.name AS name, c.slug AS slug FROM blog_post_categories pc JOIN blog_categories c ON c.id = pc.category_id ORDER BY c.name COLLATE NOCASE ASC',
    )
    .all() as TaxonomyRefRow[];
  for (const row of categoryRows) {
    if (!wanted.has(row.post_id)) continue;
    const list = categories.get(row.post_id) ?? [];
    list.push({ id: row.id, name: row.name, slug: row.slug });
    categories.set(row.post_id, list);
  }
  const tagRows = getDatabase()
    .prepare(
      'SELECT pt.post_id AS post_id, t.id AS id, t.name AS name, t.slug AS slug FROM blog_post_tags pt JOIN blog_tags t ON t.id = pt.tag_id ORDER BY t.name COLLATE NOCASE ASC',
    )
    .all() as TaxonomyRefRow[];
  for (const row of tagRows) {
    if (!wanted.has(row.post_id)) continue;
    const list = tags.get(row.post_id) ?? [];
    list.push({ id: row.id, name: row.name, slug: row.slug });
    tags.set(row.post_id, list);
  }
  return posts.map((post) => ({
    ...post,
    categories: categories.get(post.id) ?? [],
    tags: tags.get(post.id) ?? [],
  }));
}

function excerptFromBody(body: BlogBlock[]): string {
  const first = body[0];
  if (!first) return '';
  const text =
    first.type === 'paragraph' || first.type === 'heading'
      ? first.text
      : first.type === 'list'
        ? first.items.join(' ')
        : first.answer;
  const trimmed = text.trim();
  if (trimmed.length <= 200) return trimmed;
  const cut = trimmed.slice(0, 200);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function resolveExcerpt(excerpt: string, body: BlogBlock[]): string {
  const trimmed = excerpt.trim();
  return trimmed || excerptFromBody(body);
}

export interface ListPostsFilters {
  categorySlug?: string;
  tagSlug?: string;
}

export function listPosts(
  query: BlogQuery & { status?: BlogStatus } & ListPostsFilters,
): { posts: BlogPost[]; total: number } {
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (query.status) {
    conditions.push('p.status = ?');
    params.push(query.status);
  }
  if (query.q) {
    conditions.push('(p.title LIKE ? OR p.excerpt LIKE ?)');
    params.push(`%${query.q}%`, `%${query.q}%`);
  }
  if (query.categorySlug) {
    conditions.push(
      'EXISTS (SELECT 1 FROM blog_post_categories pc JOIN blog_categories c ON c.id = pc.category_id WHERE pc.post_id = p.id AND c.slug = ?)',
    );
    params.push(query.categorySlug);
  }
  if (query.tagSlug) {
    conditions.push(
      'EXISTS (SELECT 1 FROM blog_post_tags pt JOIN blog_tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id AND t.slug = ?)',
    );
    params.push(query.tagSlug);
  }
  const clause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const db = getDatabase();
  const totalRow = db.prepare(`SELECT COUNT(*) AS total FROM blog_posts p ${clause}`).get(...params) as
    | { total: number }
    | undefined;
  const rows = db
    .prepare(
      `SELECT ${POST_COLUMNS} ${POST_FROM} ${clause} ORDER BY p.sticky DESC, p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, query.limit, (query.page - 1) * query.limit) as BlogPostRow[];
  return { posts: withTaxonomies(rows.map(fromRow)), total: totalRow?.total ?? 0 };
}

export function getPostById(id: string): BlogPost | undefined {
  const row = getDatabase()
    .prepare(`SELECT ${POST_COLUMNS} ${POST_FROM} WHERE p.id = ?`)
    .get(id) as BlogPostRow | undefined;
  return row ? withTaxonomies([fromRow(row)])[0] : undefined;
}

/** Whether any published post references this media id as cover or in its body, making its file public. */
export function publishedPostReferencesMedia(mediaId: string): boolean {
  const row = getDatabase()
    .prepare(
      "SELECT 1 AS found FROM blog_posts WHERE status = 'published' AND (cover_media_id = ? OR body_json LIKE ?) LIMIT 1",
    )
    .get(mediaId, `%${mediaId}%`) as { found: number } | undefined;
  return row !== undefined;
}

export interface PostMediaUsage {
  postId: string;
  slug: string;
  title: string;
  status: BlogPost['status'];
}

/** Every post referencing this media id as cover or in its body, newest edit first. */
export function listPostsReferencingMedia(mediaId: string): PostMediaUsage[] {
  const rows = getDatabase()
    .prepare(
      'SELECT id, slug, title, status FROM blog_posts WHERE cover_media_id = ? OR body_json LIKE ? ORDER BY updated_at DESC, id DESC',
    )
    .all(mediaId, `%${mediaId}%`) as Array<{ id: string; slug: string; title: string; status: BlogPost['status'] }>;
  return rows.map((row) => ({ postId: row.id, slug: row.slug, title: row.title, status: row.status }));
}

export function getPostBySlug(slug: string): BlogPost | undefined {
  const row = getDatabase()
    .prepare(`SELECT ${POST_COLUMNS} ${POST_FROM} WHERE p.slug = ?`)
    .get(slug) as BlogPostRow | undefined;
  return row ? withTaxonomies([fromRow(row)])[0] : undefined;
}

function taxonomyIdsExist(categoryIds: readonly string[], tagIds: readonly string[]): boolean {
  const db = getDatabase();
  for (const id of categoryIds) {
    const found = db.prepare('SELECT 1 AS found FROM blog_categories WHERE id = ?').get(id) as { found: number } | undefined;
    if (!found) return false;
  }
  for (const id of tagIds) {
    const found = db.prepare('SELECT 1 AS found FROM blog_tags WHERE id = ?').get(id) as { found: number } | undefined;
    if (!found) return false;
  }
  return true;
}

function replacePostTaxonomies(postId: string, categoryIds: readonly string[], tagIds: readonly string[]): void {
  const db = getDatabase();
  db.prepare('DELETE FROM blog_post_categories WHERE post_id = ?').run(postId);
  db.prepare('DELETE FROM blog_post_tags WHERE post_id = ?').run(postId);
  const insertCategory = db.prepare('INSERT INTO blog_post_categories (post_id, category_id) VALUES (?, ?)');
  for (const categoryId of new Set(categoryIds)) insertCategory.run(postId, categoryId);
  const insertTag = db.prepare('INSERT INTO blog_post_tags (post_id, tag_id) VALUES (?, ?)');
  for (const tagId of new Set(tagIds)) insertTag.run(postId, tagId);
}

export type CreatePostResult =
  | { status: 'created'; post: BlogPost }
  | { status: 'slug-taken' }
  | { status: 'taxonomy-missing' };

export function createPost(input: BlogPostCreateInput, authorId: string): CreatePostResult {
  const db = getDatabase();
  const clash = db.prepare('SELECT id FROM blog_posts WHERE slug = ?').get(input.slug) as { id: string } | undefined;
  if (clash) return { status: 'slug-taken' };
  if (!taxonomyIdsExist(input.categoryIds, input.tagIds)) return { status: 'taxonomy-missing' };
  const now = nowSeconds();
  const status = input.status ?? 'draft';
  const id = randomUUID();
  const apply = db.transaction(() => {
    db.prepare(
      `INSERT INTO blog_posts
         (id, slug, title, excerpt, body_json, status, seo_title, seo_description, author_id,
          cover_media_id, sticky, revision, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      id,
      input.slug,
      input.title,
      resolveExcerpt(input.excerpt, input.body),
      JSON.stringify(input.body),
      status,
      input.seoTitle ?? null,
      input.seoDescription ?? null,
      authorId,
      input.coverMediaId ?? null,
      input.sticky ? 1 : 0,
      status === 'published' ? now : null,
      now,
      now,
    );
    replacePostTaxonomies(id, input.categoryIds, input.tagIds);
  });
  apply();
  const post = getPostById(id);
  if (!post) throw new Error('Created blog post could not be re-read');
  return { status: 'created', post };
}

export type UpdatePostResult =
  | { status: 'updated'; post: BlogPost }
  | { status: 'stale'; current: BlogPost }
  | { status: 'slug-taken' }
  | { status: 'taxonomy-missing' }
  | { status: 'not-found' };

export function updatePost(id: string, input: BlogPostUpdateInput): UpdatePostResult {
  const apply = getDatabase().transaction((postId: string, edit: BlogPostUpdateInput): UpdatePostResult => {
    const current = getPostById(postId);
    if (!current) return { status: 'not-found' };
    if (current.revision !== edit.revision) return { status: 'stale', current };
    const clash = getDatabase()
      .prepare('SELECT id FROM blog_posts WHERE slug = ? AND id <> ?')
      .get(edit.slug, postId) as { id: string } | undefined;
    if (clash) return { status: 'slug-taken' };
    if (!taxonomyIdsExist(edit.categoryIds, edit.tagIds)) return { status: 'taxonomy-missing' };
    const now = nowSeconds();
    getDatabase()
      .prepare(
        `UPDATE blog_posts
         SET slug = ?, title = ?, excerpt = ?, body_json = ?, status = ?, seo_title = ?, seo_description = ?,
             cover_media_id = ?, sticky = ?,
             revision = revision + 1, published_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        edit.slug,
        edit.title,
        resolveExcerpt(edit.excerpt, edit.body),
        JSON.stringify(edit.body),
        edit.status,
        edit.seoTitle ?? null,
        edit.seoDescription ?? null,
        edit.coverMediaId ?? null,
        edit.sticky ? 1 : 0,
        edit.status === 'published' ? (current.publishedAt ?? now) : current.publishedAt,
        now,
        postId,
      );
    replacePostTaxonomies(postId, edit.categoryIds, edit.tagIds);
    const post = getPostById(postId);
    if (!post) throw new Error('Updated blog post could not be re-read');
    return { status: 'updated', post };
  });
  return apply(id, input);
}

export function deletePost(id: string): boolean {
  return getDatabase().prepare('DELETE FROM blog_posts WHERE id = ?').run(id).changes > 0;
}

interface TaxonomyRow {
  id: string;
  name: string;
  slug: string;
  description: string;
  revision: number;
  created_at: number;
  updated_at: number;
  total_count: number;
  published_count: number;
}

function slugFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'item';
}

function categoryFromRow(row: TaxonomyRow): BlogCategory {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    postCount: row.total_count,
    publishedCount: row.published_count,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function tagFromRow(row: TaxonomyRow): BlogTag {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    postCount: row.total_count,
    publishedCount: row.published_count,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const CATEGORY_COUNTS =
  'SELECT c.id, c.name, c.slug, c.description, c.revision, c.created_at, c.updated_at, COUNT(p.id) AS total_count, COALESCE(SUM(CASE WHEN p.status = \'published\' THEN 1 ELSE 0 END), 0) AS published_count FROM blog_categories c LEFT JOIN blog_post_categories pc ON pc.category_id = c.id LEFT JOIN blog_posts p ON p.id = pc.post_id';
const TAG_COUNTS =
  'SELECT t.id, t.name, t.slug, t.description, t.revision, t.created_at, t.updated_at, COUNT(p.id) AS total_count, COALESCE(SUM(CASE WHEN p.status = \'published\' THEN 1 ELSE 0 END), 0) AS published_count FROM blog_tags t LEFT JOIN blog_post_tags pt ON pt.tag_id = t.id LEFT JOIN blog_posts p ON p.id = pt.post_id';

export function listCategories(publishedOnly = false): BlogCategory[] {
  const rows = getDatabase()
    .prepare(`${CATEGORY_COUNTS} GROUP BY c.id ORDER BY c.name COLLATE NOCASE ASC`)
    .all() as TaxonomyRow[];
  const categories = rows.map(categoryFromRow);
  return publishedOnly ? categories.filter((category) => category.publishedCount > 0) : categories;
}

export function listTags(publishedOnly = false): BlogTag[] {
  const rows = getDatabase()
    .prepare(`${TAG_COUNTS} GROUP BY t.id ORDER BY t.name COLLATE NOCASE ASC`)
    .all() as TaxonomyRow[];
  const tags = rows.map(tagFromRow);
  return publishedOnly ? tags.filter((tag) => tag.publishedCount > 0) : tags;
}

function getCategoryById(id: string): BlogCategory | undefined {
  const row = getDatabase()
    .prepare(`${CATEGORY_COUNTS} WHERE c.id = ? GROUP BY c.id`)
    .get(id) as TaxonomyRow | undefined;
  return row ? categoryFromRow(row) : undefined;
}

function getTagById(id: string): BlogTag | undefined {
  const row = getDatabase()
    .prepare(`${TAG_COUNTS} WHERE t.id = ? GROUP BY t.id`)
    .get(id) as TaxonomyRow | undefined;
  return row ? tagFromRow(row) : undefined;
}

export type CreateCategoryResult = { status: 'created'; category: BlogCategory } | { status: 'slug-taken' };
export type UpdateCategoryResult =
  | { status: 'updated'; category: BlogCategory }
  | { status: 'stale'; current: BlogCategory }
  | { status: 'slug-taken' }
  | { status: 'not-found' };

export function createCategory(input: BlogCategoryCreateInput): CreateCategoryResult {
  const slug = input.slug ?? slugFromName(input.name);
  const db = getDatabase();
  const clash = db.prepare('SELECT id FROM blog_categories WHERE slug = ?').get(slug) as { id: string } | undefined;
  if (clash) return { status: 'slug-taken' };
  const now = nowSeconds();
  const id = randomUUID();
  db.prepare('INSERT INTO blog_categories (id, name, slug, description, revision, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(id, input.name, slug, input.description, now, now);
  const category = getCategoryById(id);
  if (!category) throw new Error('Created blog category could not be re-read');
  return { status: 'created', category };
}

export function updateCategory(id: string, input: BlogCategoryUpdateInput): UpdateCategoryResult {
  const apply = getDatabase().transaction((categoryId: string, edit: BlogCategoryUpdateInput): UpdateCategoryResult => {
    const current = getCategoryById(categoryId);
    if (!current) return { status: 'not-found' };
    if (current.revision !== edit.revision) return { status: 'stale', current };
    const slug = edit.slug ?? current.slug;
    const clash = getDatabase()
      .prepare('SELECT id FROM blog_categories WHERE slug = ? AND id <> ?')
      .get(slug, categoryId) as { id: string } | undefined;
    if (clash) return { status: 'slug-taken' };
    getDatabase()
      .prepare('UPDATE blog_categories SET name = ?, slug = ?, description = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
      .run(edit.name, slug, edit.description, nowSeconds(), categoryId);
    const category = getCategoryById(categoryId);
    if (!category) throw new Error('Updated blog category could not be re-read');
    return { status: 'updated', category };
  });
  return apply(id, input);
}

export function deleteCategory(id: string): boolean {
  const apply = getDatabase().transaction((categoryId: string) => {
    getDatabase().prepare('DELETE FROM blog_post_categories WHERE category_id = ?').run(categoryId);
    return getDatabase().prepare('DELETE FROM blog_categories WHERE id = ?').run(categoryId).changes > 0;
  });
  return apply(id);
}

export type CreateTagResult = { status: 'created'; tag: BlogTag } | { status: 'slug-taken' };
export type UpdateTagResult =
  | { status: 'updated'; tag: BlogTag }
  | { status: 'stale'; current: BlogTag }
  | { status: 'slug-taken' }
  | { status: 'not-found' };

export function createTag(input: BlogTagCreateInput): CreateTagResult {
  const slug = input.slug ?? slugFromName(input.name);
  const db = getDatabase();
  const clash = db.prepare('SELECT id FROM blog_tags WHERE slug = ?').get(slug) as { id: string } | undefined;
  if (clash) return { status: 'slug-taken' };
  const now = nowSeconds();
  const id = randomUUID();
  db.prepare('INSERT INTO blog_tags (id, name, slug, description, revision, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(id, input.name, slug, input.description, now, now);
  const tag = getTagById(id);
  if (!tag) throw new Error('Created blog tag could not be re-read');
  return { status: 'created', tag };
}

export function updateTag(id: string, input: BlogTagUpdateInput): UpdateTagResult {
  const apply = getDatabase().transaction((tagId: string, edit: BlogTagUpdateInput): UpdateTagResult => {
    const current = getTagById(tagId);
    if (!current) return { status: 'not-found' };
    if (current.revision !== edit.revision) return { status: 'stale', current };
    const slug = edit.slug ?? current.slug;
    const clash = getDatabase()
      .prepare('SELECT id FROM blog_tags WHERE slug = ? AND id <> ?')
      .get(slug, tagId) as { id: string } | undefined;
    if (clash) return { status: 'slug-taken' };
    getDatabase()
      .prepare('UPDATE blog_tags SET name = ?, slug = ?, description = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
      .run(edit.name, slug, edit.description, nowSeconds(), tagId);
    const tag = getTagById(tagId);
    if (!tag) throw new Error('Updated blog tag could not be re-read');
    return { status: 'updated', tag };
  });
  return apply(id, input);
}

export function deleteTag(id: string): boolean {
  const apply = getDatabase().transaction((tagId: string) => {
    getDatabase().prepare('DELETE FROM blog_post_tags WHERE tag_id = ?').run(tagId);
    return getDatabase().prepare('DELETE FROM blog_tags WHERE id = ?').run(tagId).changes > 0;
  });
  return apply(id);
}
