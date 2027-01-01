import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../shared/database';
import {
  blogBlockSchema,
  type BlogBlock,
  type BlogPost,
  type BlogPostCreateInput,
  type BlogPostUpdateInput,
  type BlogQuery,
  type BlogStatus,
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
  revision: number;
  published_at: number | null;
  created_at: number;
  updated_at: number;
}

const POST_COLUMNS =
  'id, slug, title, excerpt, body_json, status, seo_title, seo_description, author_id, revision, published_at, created_at, updated_at';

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
    revision: row.revision,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function listPosts(query: BlogQuery & { status?: BlogStatus }): { posts: BlogPost[]; total: number } {
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (query.status) {
    conditions.push('status = ?');
    params.push(query.status);
  }
  if (query.q) {
    conditions.push('(title LIKE ? OR excerpt LIKE ?)');
    params.push(`%${query.q}%`, `%${query.q}%`);
  }
  const clause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const db = getDatabase();
  const totalRow = db.prepare(`SELECT COUNT(*) AS total FROM blog_posts ${clause}`).get(...params) as
    | { total: number }
    | undefined;
  const rows = db
    .prepare(
      `SELECT ${POST_COLUMNS} FROM blog_posts ${clause} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, query.limit, (query.page - 1) * query.limit) as BlogPostRow[];
  return { posts: rows.map(fromRow), total: totalRow?.total ?? 0 };
}

export function getPostById(id: string): BlogPost | undefined {
  const row = getDatabase()
    .prepare(`SELECT ${POST_COLUMNS} FROM blog_posts WHERE id = ?`)
    .get(id) as BlogPostRow | undefined;
  return row ? fromRow(row) : undefined;
}

/** Whether any published post references this media id in its body, making its file public. B1 adds cover_media_id to this check; B3's image blocks reference media ids in the same JSON. */
export function publishedPostReferencesMedia(mediaId: string): boolean {
  const row = getDatabase()
    .prepare("SELECT 1 AS found FROM blog_posts WHERE status = 'published' AND body_json LIKE ? LIMIT 1")
    .get(`%${mediaId}%`) as { found: number } | undefined;
  return row !== undefined;
}

export interface PostMediaUsage {
  postId: string;
  slug: string;
  title: string;
  status: BlogPost['status'];
}

/** Every post referencing this media id in its body, newest edit first. */
export function listPostsReferencingMedia(mediaId: string): PostMediaUsage[] {
  const rows = getDatabase()
    .prepare(
      "SELECT id, slug, title, status FROM blog_posts WHERE body_json LIKE ? ORDER BY updated_at DESC, id DESC",
    )
    .all(`%${mediaId}%`) as Array<{ id: string; slug: string; title: string; status: BlogPost['status'] }>;
  return rows.map((row) => ({ postId: row.id, slug: row.slug, title: row.title, status: row.status }));
}

export function getPostBySlug(slug: string): BlogPost | undefined {
  const row = getDatabase()
    .prepare(`SELECT ${POST_COLUMNS} FROM blog_posts WHERE slug = ?`)
    .get(slug) as BlogPostRow | undefined;
  return row ? fromRow(row) : undefined;
}

export type CreatePostResult = { status: 'created'; post: BlogPost } | { status: 'slug-taken' };

export function createPost(input: BlogPostCreateInput, authorId: string): CreatePostResult {
  const db = getDatabase();
  const clash = db.prepare('SELECT id FROM blog_posts WHERE slug = ?').get(input.slug) as { id: string } | undefined;
  if (clash) return { status: 'slug-taken' };
  const now = nowSeconds();
  const status = input.status ?? 'draft';
  const id = randomUUID();
  db.prepare(
    `INSERT INTO blog_posts
       (id, slug, title, excerpt, body_json, status, seo_title, seo_description, author_id, revision, published_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  ).run(
    id,
    input.slug,
    input.title,
    input.excerpt,
    JSON.stringify(input.body),
    status,
    input.seoTitle ?? null,
    input.seoDescription ?? null,
    authorId,
    status === 'published' ? now : null,
    now,
    now,
  );
  const post = getPostById(id);
  if (!post) throw new Error('Created blog post could not be re-read');
  return { status: 'created', post };
}

export type UpdatePostResult =
  | { status: 'updated'; post: BlogPost }
  | { status: 'stale'; current: BlogPost }
  | { status: 'slug-taken' }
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
    const now = nowSeconds();
    getDatabase()
      .prepare(
        `UPDATE blog_posts
         SET slug = ?, title = ?, excerpt = ?, body_json = ?, status = ?, seo_title = ?, seo_description = ?,
             revision = revision + 1, published_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        edit.slug,
        edit.title,
        edit.excerpt,
        JSON.stringify(edit.body),
        edit.status,
        edit.seoTitle ?? null,
        edit.seoDescription ?? null,
        edit.status === 'published' ? (current.publishedAt ?? now) : current.publishedAt,
        now,
        postId,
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
