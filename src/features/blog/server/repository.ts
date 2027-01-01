import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../shared/database';
import {
  blogAutosaveSchema,
  blogBlockSchema,
  type BlogAdminComment,
  type BlogAutosaveInput,
  type BlogCommentStatus,
  type BlogPublicComment,
  type BlogAutosaveRecord,
  type BlogBlock,
  type BlogCategory,
  type BlogCategoryCreateInput,
  type BlogCategoryUpdateInput,
  type BlogPost,
  type BlogPostCreateInput,
  type BlogPostUpdateInput,
  type BlogQuery,
  type BlogStatus,
  type BlogRevision,
  type BlogRevisionDetail,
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
  show_excerpt: number;
  revision: number;
  published_at: number | null;
  created_at: number;
  updated_at: number;
}

const POST_COLUMNS =
  'p.id, p.slug, p.title, p.excerpt, p.show_excerpt, p.body_json, p.status, p.seo_title, p.seo_description, p.author_id, p.cover_media_id, p.sticky, cover.alt_text AS cover_alt_text, p.revision, p.published_at, p.created_at, p.updated_at';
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
    showExcerpt: row.show_excerpt === 1,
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

function stripInlineSyntax(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[*_`]/g, '')
    .trim();
}

function excerptFromBody(body: BlogBlock[]): string {
  let text = '';
  for (const block of body) {
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'quote') {
      text = block.text;
      break;
    }
    if (block.type === 'list') {
      text = block.items.join(' ');
      break;
    }
    if (block.type === 'faq') {
      text = block.answer;
      break;
    }
  }
  const trimmed = stripInlineSyntax(text);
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
  authorId?: string;
}

/** Flips due scheduled posts to published; returns their slugs for cache invalidation. */
export function promoteDueScheduledPosts(now = nowSeconds()): string[] {
  const db = getDatabase();
  const due = db
    .prepare("SELECT slug FROM blog_posts WHERE status = 'scheduled' AND published_at <= ?")
    .all(now) as Array<{ slug: string }>;
  if (due.length > 0) {
    db.prepare("UPDATE blog_posts SET status = 'published' WHERE status = 'scheduled' AND published_at <= ?").run(now);
  }
  return due.map((row) => row.slug);
}

export function listPosts(
  query: BlogQuery & { status?: BlogStatus } & ListPostsFilters,
): { posts: BlogPost[]; total: number } {
  promoteDueScheduledPosts();
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (!query.status) {
    conditions.push("p.status <> 'trashed'");
  }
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
  if (query.authorId) {
    conditions.push('p.author_id = ?');
    params.push(query.authorId);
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

/** Published posts sharing a category or tag with this post, newest first. */
export function listRelatedPosts(post: BlogPost, limit = 3): BlogPost[] {
  if (post.categories.length === 0 && post.tags.length === 0) return [];
  const categoryIds = new Set(post.categories.map((category) => category.id));
  const tagIds = new Set(post.tags.map((tag) => tag.id));
  return listPosts({ page: 1, limit: 100, status: 'published' }).posts
    .filter(
      (candidate) =>
        candidate.id !== post.id &&
        (candidate.categories.some((category) => categoryIds.has(category.id)) ||
          candidate.tags.some((tag) => tagIds.has(tag.id))),
    )
    .slice(0, limit);
}

export interface AdjacentPosts {
  previous: BlogPost | null;
  next: BlogPost | null;
}

/** Chronological neighbours of a published post (previous = older, next = newer). */
export function adjacentPosts(post: BlogPost): AdjacentPosts {
  const chronological = [...listPosts({ page: 1, limit: 100, status: 'published' }).posts].sort(
    (a, b) => (a.publishedAt ?? a.updatedAt) - (b.publishedAt ?? b.updatedAt),
  );
  const index = chronological.findIndex((candidate) => candidate.id === post.id);
  if (index < 0) return { previous: null, next: null };
  return { previous: chronological[index - 1] ?? null, next: chronological[index + 1] ?? null };
}

interface BlogCommentRow {
  id: string;
  post_id: string;
  parent_id: string | null;
  author_name: string;
  author_email: string;
  author_id: string | null;
  body: string;
  status: string;
  ip_hash: string;
  created_at: number;
  updated_at: number;
  post_title?: string;
  post_slug?: string;
}

const COMMENT_COLUMNS =
  'c.id, c.post_id, c.parent_id, c.author_name, c.author_email, c.author_id, c.body, c.status, c.ip_hash, c.created_at, c.updated_at';

function commentToAdmin(row: BlogCommentRow): BlogAdminComment {
  return {
    id: row.id,
    postId: row.post_id,
    postTitle: row.post_title ?? '',
    postSlug: row.post_slug ?? '',
    parentId: row.parent_id,
    authorName: row.author_name,
    authorEmail: row.author_email,
    authorId: row.author_id,
    body: row.body,
    status: row.status as BlogCommentStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createComment(input: {
  postId: string;
  parentId: string | null;
  authorName: string;
  authorEmail: string;
  authorId: string | null;
  body: string;
  ipHash: string;
}): BlogAdminComment {
  const id = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  getDatabase()
    .prepare(
      `INSERT INTO blog_comments (id, post_id, parent_id, author_name, author_email, author_id, body, status, ip_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .run(id, input.postId, input.parentId, input.authorName, input.authorEmail, input.authorId, input.body, input.ipHash, now, now);
  return commentToAdmin(
    getDatabase()
      .prepare(`SELECT ${COMMENT_COLUMNS}, p.title AS post_title, p.slug AS post_slug FROM blog_comments c JOIN blog_posts p ON p.id = c.post_id WHERE c.id = ?`)
      .get(id) as BlogCommentRow,
  );
}

export function findCommentParent(id: string): { postId: string; parentId: string | null } | undefined {
  const row = getDatabase().prepare('SELECT post_id, parent_id FROM blog_comments WHERE id = ?').get(id) as
    | { post_id: string; parent_id: string | null }
    | undefined;
  return row ? { postId: row.post_id, parentId: row.parent_id } : undefined;
}

export function listApprovedCommentThreads(postId: string): BlogPublicComment[] {
  const rows = getDatabase()
    .prepare(`SELECT ${COMMENT_COLUMNS} FROM blog_comments c WHERE c.post_id = ? AND c.status = 'approved' ORDER BY c.created_at ASC`)
    .all(postId) as BlogCommentRow[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const roots: BlogPublicComment[] = [];
  for (const row of rows) {
    const parent = row.parent_id ? byId.get(row.parent_id) : undefined;
    if (!parent || parent.parent_id !== null) {
      roots.push({
        id: row.id,
        parentId: parent ? row.parent_id : null,
        authorName: row.author_name,
        body: row.body,
        createdAt: row.created_at,
        replies: [],
      });
    }
  }
  for (const row of rows) {
    if (!row.parent_id) continue;
    const root = roots.find((candidate) => candidate.id === row.parent_id);
    if (root) {
      root.replies.push({ id: row.id, authorName: row.author_name, body: row.body, createdAt: row.created_at });
    }
  }
  return roots;
}

export function listAdminComments(input: {
  status?: BlogCommentStatus;
  page: number;
  limit: number;
}): { comments: BlogAdminComment[]; total: number; counts: Record<BlogCommentStatus, number> } {
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (input.status) {
    conditions.push('c.status = ?');
    params.push(input.status);
  }
  const clause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const totalRow = getDatabase()
    .prepare(`SELECT COUNT(*) AS total FROM blog_comments c ${clause}`)
    .get(...params) as { total: number };
  const rows = getDatabase()
    .prepare(
      `SELECT ${COMMENT_COLUMNS}, p.title AS post_title, p.slug AS post_slug
       FROM blog_comments c JOIN blog_posts p ON p.id = c.post_id ${clause}
       ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, input.limit, (input.page - 1) * input.limit) as BlogCommentRow[];
  const countRows = getDatabase()
    .prepare('SELECT status, COUNT(*) AS total FROM blog_comments GROUP BY status')
    .all() as Array<{ status: BlogCommentStatus; total: number }>;
  const counts: Record<BlogCommentStatus, number> = { pending: 0, approved: 0, spam: 0 };
  for (const row of countRows) counts[row.status] = row.total;
  return { comments: rows.map(commentToAdmin), total: totalRow.total, counts };
}

export function moderateComment(id: string, status: BlogCommentStatus): BlogAdminComment | undefined {
  const result = getDatabase()
    .prepare('UPDATE blog_comments SET status = ?, updated_at = ? WHERE id = ?')
    .run(status, Math.floor(Date.now() / 1000), id);
  if (result.changes === 0) return undefined;
  return commentToAdmin(
    getDatabase()
      .prepare(`SELECT ${COMMENT_COLUMNS}, p.title AS post_title, p.slug AS post_slug FROM blog_comments c JOIN blog_posts p ON p.id = c.post_id WHERE c.id = ?`)
      .get(id) as BlogCommentRow,
  );
}

export function deleteComment(id: string): boolean {
  return getDatabase().prepare('DELETE FROM blog_comments WHERE id = ?').run(id).changes > 0;
}

export function countCommentsByIpSince(ipHash: string, since: number): number {
  const row = getDatabase()
    .prepare('SELECT COUNT(*) AS total FROM blog_comments WHERE ip_hash = ? AND created_at >= ?')
    .get(ipHash, since) as { total: number };
  return row.total;
}

export function clonePost(id: string, actorId: string): BlogPost {
  const source = getPostById(id);
  if (!source) throw new Error(`Cannot clone missing post ${id}`);
  let slug = `${source.slug}-copy`;
  let suffix = 2;
  while (getPostBySlug(slug)) {
    slug = `${source.slug}-copy-${suffix}`;
    suffix += 1;
  }
  const result = createPost(
    {
      title: `${source.title} (copy)`,
      slug,
      excerpt: source.excerpt,
      body: JSON.parse(JSON.stringify(source.body)) as BlogBlock[],
      status: 'draft',
      seoTitle: source.seoTitle ?? undefined,
      seoDescription: source.seoDescription ?? undefined,
      coverMediaId: source.coverMediaId,
      sticky: source.sticky,
      showExcerpt: source.showExcerpt,
      categoryIds: source.categories.map((category) => category.id),
      tagIds: source.tags.map((tag) => tag.id),
      scheduledAt: null,
    },
    actorId,
  );
  if (result.status !== 'created') throw new Error(`Cannot clone post ${id}: ${result.status}`);
  return result.post;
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

interface SnapshotFields {
  title: string;
  slug: string;
  excerpt: string;
  body: BlogBlock[];
  status: BlogStatus;
  seoTitle: string | null;
  seoDescription: string | null;
  coverMediaId: string | null;
  publishedAt: number | null;
  sticky: boolean;
  showExcerpt: boolean;
  categoryIds: readonly string[];
  tagIds: readonly string[];
}

function insertSnapshot(postId: string, revisionNo: number, fields: SnapshotFields, authorId: string, now: number): void {
  getDatabase()
    .prepare(
      `INSERT INTO blog_post_revisions
         (id, post_id, revision, title, slug, excerpt, body_json, status, seo_title, seo_description,
          cover_media_id, sticky, show_excerpt, published_at, category_ids_json, tag_ids_json, author_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      postId,
      revisionNo,
      fields.title,
      fields.slug,
      fields.excerpt,
      JSON.stringify(fields.body),
      fields.status,
      fields.seoTitle,
      fields.seoDescription,
      fields.coverMediaId,
      fields.sticky ? 1 : 0,
      fields.showExcerpt ? 1 : 0,
      fields.publishedAt,
      JSON.stringify([...fields.categoryIds]),
      JSON.stringify([...fields.tagIds]),
      authorId,
      now,
    );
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
  const publishedAt = status === 'scheduled' ? (input.scheduledAt ?? now) : status === 'published' ? now : null;
  const excerpt = resolveExcerpt(input.excerpt, input.body);
  const id = randomUUID();
  const apply = db.transaction(() => {
    db.prepare(
      `INSERT INTO blog_posts
         (id, slug, title, excerpt, show_excerpt, body_json, status, seo_title, seo_description, author_id,
          cover_media_id, sticky, revision, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      id,
      input.slug,
      input.title,
      excerpt,
      input.showExcerpt !== false ? 1 : 0,
      JSON.stringify(input.body),
      status,
      input.seoTitle ?? null,
      input.seoDescription ?? null,
      authorId,
      input.coverMediaId ?? null,
      input.sticky ? 1 : 0,
      publishedAt,
      now,
      now,
    );
    replacePostTaxonomies(id, input.categoryIds, input.tagIds);
    insertSnapshot(
      id,
      1,
      {
        title: input.title,
        slug: input.slug,
        excerpt,
        body: input.body,
        status,
        seoTitle: input.seoTitle ?? null,
        seoDescription: input.seoDescription ?? null,
        coverMediaId: input.coverMediaId ?? null,
        publishedAt,
        sticky: input.sticky,
        showExcerpt: input.showExcerpt !== false,
        categoryIds: input.categoryIds,
        tagIds: input.tagIds,
      },
      authorId,
      now,
    );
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

export function updatePost(id: string, input: BlogPostUpdateInput, editorId: string): UpdatePostResult {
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
    const excerpt = resolveExcerpt(edit.excerpt, edit.body);
    const publishedAt =
      edit.status === 'scheduled'
        ? (edit.scheduledAt ?? current.publishedAt)
        : edit.status === 'published'
          ? current.status === 'scheduled'
            ? now
            : (current.publishedAt ?? now)
          : current.publishedAt;
    getDatabase()
      .prepare(
        `UPDATE blog_posts
         SET slug = ?, title = ?, excerpt = ?, show_excerpt = ?, body_json = ?, status = ?, seo_title = ?, seo_description = ?,
             cover_media_id = ?, sticky = ?,
             revision = revision + 1, published_at = ?, updated_at = ?,
             autosave_json = NULL, autosave_at = NULL
         WHERE id = ?`,
      )
      .run(
        edit.slug,
        edit.title,
        excerpt,
        edit.showExcerpt !== false ? 1 : 0,
        JSON.stringify(edit.body),
        edit.status,
        edit.seoTitle ?? null,
        edit.seoDescription ?? null,
        edit.coverMediaId ?? null,
        edit.sticky ? 1 : 0,
        publishedAt,
        now,
        postId,
      );
    replacePostTaxonomies(postId, edit.categoryIds, edit.tagIds);
    insertSnapshot(
      postId,
      current.revision + 1,
      {
        title: edit.title,
        slug: edit.slug,
        excerpt,
        body: edit.body,
        status: edit.status,
        seoTitle: edit.seoTitle ?? null,
        seoDescription: edit.seoDescription ?? null,
        coverMediaId: edit.coverMediaId ?? null,
        publishedAt,
        sticky: edit.sticky,
        showExcerpt: edit.showExcerpt !== false,
        categoryIds: edit.categoryIds,
        tagIds: edit.tagIds,
      },
      editorId,
      now,
    );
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

export function trashPost(id: string): boolean {
  const current = getPostById(id);
  if (!current || current.status === 'trashed') return false;
  const now = nowSeconds();
  return (
    getDatabase()
      .prepare(
        "UPDATE blog_posts SET status = 'trashed', pre_trash_status = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
      )
      .run(current.status, now, id).changes > 0
  );
}

export function restorePost(id: string): BlogPost | undefined {
  const row = getDatabase()
    .prepare('SELECT pre_trash_status FROM blog_posts WHERE id = ?')
    .get(id) as { pre_trash_status: string | null } | undefined;
  if (!row) return undefined;
  const status = row.pre_trash_status === 'scheduled' || row.pre_trash_status === 'published' || row.pre_trash_status === 'archived'
    ? row.pre_trash_status
    : 'draft';
  getDatabase()
    .prepare('UPDATE blog_posts SET status = ?, pre_trash_status = NULL, revision = revision + 1, updated_at = ? WHERE id = ?')
    .run(status, nowSeconds(), id);
  return getPostById(id);
}

interface RevisionRow {
  id: string;
  revision: number;
  title: string;
  slug: string;
  excerpt: string;
  body_json: string;
  status: BlogStatus;
  seo_title: string | null;
  seo_description: string | null;
  cover_media_id: string | null;
  sticky: number;
  show_excerpt: number;
  published_at: number | null;
  category_ids_json: string;
  tag_ids_json: string;
  author_id: string;
  created_at: number;
}

function stringIdsFrom(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

function revisionFromRow(row: RevisionRow): BlogRevision {
  return {
    id: row.id,
    revision: row.revision,
    title: row.title,
    slug: row.slug,
    status: row.status,
    excerpt: row.excerpt,
    authorId: row.author_id,
    createdAt: row.created_at,
  };
}

function revisionDetailFromRow(row: RevisionRow): BlogRevisionDetail {
  return {
    id: row.id,
    revision: row.revision,
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    showExcerpt: row.show_excerpt === 1,
    body: blocksFrom(row.body_json),
    status: row.status,
    seoTitle: row.seo_title,
    seoDescription: row.seo_description,
    coverMediaId: row.cover_media_id,
    scheduledAt: row.status === 'scheduled' ? row.published_at : null,
    sticky: row.sticky === 1,
    categoryIds: stringIdsFrom(row.category_ids_json),
    tagIds: stringIdsFrom(row.tag_ids_json),
    authorId: row.author_id,
    createdAt: row.created_at,
  };
}

export function listRevisions(postId: string): BlogRevision[] {
  const rows = getDatabase()
    .prepare(
      'SELECT id, revision, title, slug, excerpt, body_json, status, seo_title, seo_description, cover_media_id, sticky, show_excerpt, published_at, category_ids_json, tag_ids_json, author_id, created_at FROM blog_post_revisions WHERE post_id = ? ORDER BY revision DESC',
    )
    .all(postId) as RevisionRow[];
  return rows.map(revisionFromRow);
}

export function getRevision(postId: string, revisionId: string): BlogRevisionDetail | undefined {
  const row = getDatabase()
    .prepare(
      'SELECT id, revision, title, slug, excerpt, body_json, status, seo_title, seo_description, cover_media_id, sticky, show_excerpt, published_at, category_ids_json, tag_ids_json, author_id, created_at FROM blog_post_revisions WHERE post_id = ? AND id = ?',
    )
    .get(postId, revisionId) as RevisionRow | undefined;
  return row ? revisionDetailFromRow(row) : undefined;
}

export type RestoreRevisionResult =
  | { status: 'updated'; post: BlogPost }
  | { status: 'stale'; current: BlogPost }
  | { status: 'taxonomy-missing' }
  | { status: 'not-found' };

export function restoreRevision(
  postId: string,
  revisionId: string,
  expectedRevision: number,
  editorId: string,
): RestoreRevisionResult {
  const apply = getDatabase().transaction((): RestoreRevisionResult => {
    const current = getPostById(postId);
    if (!current) return { status: 'not-found' };
    const snapshotRow = getDatabase()
      .prepare(
        'SELECT id, revision, title, slug, excerpt, body_json, status, seo_title, seo_description, cover_media_id, sticky, show_excerpt, published_at, category_ids_json, tag_ids_json, author_id, created_at FROM blog_post_revisions WHERE post_id = ? AND id = ?',
      )
      .get(postId, revisionId) as RevisionRow | undefined;
    if (!snapshotRow) return { status: 'not-found' };
    if (current.revision !== expectedRevision) return { status: 'stale', current };
    const snapshot = revisionDetailFromRow(snapshotRow);
    if (!taxonomyIdsExist(snapshot.categoryIds, snapshot.tagIds)) return { status: 'taxonomy-missing' };
    const now = nowSeconds();
    const publishedAt =
      snapshot.status === 'scheduled'
        ? snapshotRow.published_at
        : snapshot.status === 'published'
          ? current.status === 'scheduled'
            ? now
            : (snapshotRow.published_at ?? now)
          : snapshotRow.published_at;
    getDatabase()
      .prepare(
        `UPDATE blog_posts
         SET slug = ?, title = ?, excerpt = ?, show_excerpt = ?, body_json = ?, status = ?, seo_title = ?, seo_description = ?,
             cover_media_id = ?, sticky = ?,
             revision = revision + 1, published_at = ?, updated_at = ?,
             autosave_json = NULL, autosave_at = NULL
         WHERE id = ?`,
      )
      .run(
        snapshot.slug,
        snapshot.title,
        snapshot.excerpt,
        snapshot.showExcerpt ? 1 : 0,
        JSON.stringify(snapshot.body),
        snapshot.status,
        snapshot.seoTitle,
        snapshot.seoDescription,
        snapshot.coverMediaId,
        snapshot.sticky ? 1 : 0,
        publishedAt,
        now,
        postId,
      );
    replacePostTaxonomies(postId, snapshot.categoryIds, snapshot.tagIds);
    insertSnapshot(
      postId,
      current.revision + 1,
      {
        title: snapshot.title,
        slug: snapshot.slug,
        excerpt: snapshot.excerpt,
        body: snapshot.body,
        status: snapshot.status,
        seoTitle: snapshot.seoTitle,
        seoDescription: snapshot.seoDescription,
        coverMediaId: snapshot.coverMediaId,
        publishedAt,
        sticky: snapshot.sticky,
        showExcerpt: snapshot.showExcerpt,
        categoryIds: snapshot.categoryIds,
        tagIds: snapshot.tagIds,
      },
      editorId,
      now,
    );
    const post = getPostById(postId);
    if (!post) throw new Error('Restored blog post could not be re-read');
    return { status: 'updated', post };
  });
  return apply();
}

interface AutosaveWrapper {
  data: BlogAutosaveInput;
  authorId: string;
  savedAt: number;
}

export function saveAutosave(postId: string, input: BlogAutosaveInput, authorId: string): boolean {
  const now = nowSeconds();
  const wrapper: AutosaveWrapper = { data: input, authorId, savedAt: now };
  const changes = getDatabase()
    .prepare(
      "UPDATE blog_posts SET autosave_json = ?, autosave_at = ? WHERE id = ? AND status <> 'trashed'",
    )
    .run(JSON.stringify(wrapper), now, postId).changes;
  return changes > 0;
}

export function getAutosave(postId: string): BlogAutosaveRecord | null {
  const row = getDatabase()
    .prepare('SELECT autosave_json FROM blog_posts WHERE id = ?')
    .get(postId) as { autosave_json: string | null } | undefined;
  if (!row?.autosave_json) return null;
  try {
    const wrapper = JSON.parse(row.autosave_json) as AutosaveWrapper;
    const parsed = blogAutosaveSchema.safeParse(wrapper.data);
    if (!parsed.success) return null;
    return {
      ...parsed.data,
      seoTitle: parsed.data.seoTitle ?? null,
      seoDescription: parsed.data.seoDescription ?? null,
      coverMediaId: parsed.data.coverMediaId ?? null,
      scheduledAt: parsed.data.scheduledAt ?? null,
      savedAt: wrapper.savedAt,
      authorId: wrapper.authorId,
    };
  } catch {
    return null;
  }
}

export function clearAutosave(postId: string): void {
  getDatabase()
    .prepare('UPDATE blog_posts SET autosave_json = NULL, autosave_at = NULL WHERE id = ?')
    .run(postId);
}
