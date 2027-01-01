import { getDatabase } from '../../../shared/database';
import type {
  MediaItem,
  MediaKind,
  MediaQuery,
  MediaUpdateInput,
} from '../contract';
import type { DerivedVariant } from './processing';

interface VariantSize {
  width: number;
  height: number;
  bytes: number;
}

interface MediaRow {
  id: string;
  owner_id: string;
  kind: MediaKind;
  title: string;
  alt_text: string;
  caption: string;
  description: string;
  source_mime_type: string;
  mime_type: string;
  width: number;
  height: number;
  size_bytes: number;
  sizes_json: string;
  focal_x: number | null;
  focal_y: number | null;
  revision: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

const MEDIA_COLUMNS =
  'id, owner_id, kind, title, alt_text, caption, description, source_mime_type, mime_type, width, height, size_bytes, sizes_json, focal_x, focal_y, revision, created_at, updated_at, deleted_at';

function sizesFrom(value: string): Partial<Record<DerivedVariant, VariantSize>> {
  try {
    const parsed = JSON.parse(value) as Partial<Record<DerivedVariant, VariantSize>>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function fromRow(row: MediaRow): MediaItem {
  const stored = sizesFrom(row.sizes_json);
  const sizes: MediaItem['sizes'] = {};
  if (stored.thumb) sizes.thumb = { url: `/api/media/${row.id}/thumb`, ...stored.thumb };
  if (stored.medium) sizes.medium = { url: `/api/media/${row.id}/medium`, ...stored.medium };
  if (stored.large) sizes.large = { url: `/api/media/${row.id}/large`, ...stored.large };
  return {
    id: row.id,
    ownerId: row.owner_id,
    kind: row.kind,
    title: row.title,
    altText: row.alt_text,
    caption: row.caption,
    description: row.description,
    sourceMimeType: row.source_mime_type,
    mimeType: row.mime_type,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    focalX: row.focal_x,
    focalY: row.focal_y,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    url: `/api/media/${row.id}/original`,
    sizes,
  };
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export interface ListMediaParams {
  /** Owner scope; null lists every owner's media (manage_all callers only). */
  ownerId: string | null;
  query: MediaQuery;
}

export function listMedia(params: ListMediaParams): { items: MediaItem[]; total: number } {
  const conditions = ['deleted_at IS NULL'];
  const values: Array<string | number> = [];
  if (params.ownerId !== null) {
    conditions.push('owner_id = ?');
    values.push(params.ownerId);
  }
  if (params.query.kind) {
    conditions.push('kind = ?');
    values.push(params.query.kind);
  }
  if (params.query.q) {
    conditions.push('(title LIKE ? OR alt_text LIKE ? OR caption LIKE ?)');
    const pattern = `%${params.query.q}%`;
    values.push(pattern, pattern, pattern);
  }
  const clause = `WHERE ${conditions.join(' AND ')}`;
  const rows = getDatabase()
    .prepare(`SELECT ${MEDIA_COLUMNS} FROM media_items ${clause}`)
    .all(...values) as MediaRow[];
  const items = rows.map(fromRow);
  const bySort: Record<MediaQuery['sort'], (a: MediaItem, b: MediaItem) => number> = {
    newest: (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
    oldest: (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    title: (a, b) => a.title.localeCompare(b.title),
    size: (a, b) => b.sizeBytes - a.sizeBytes,
  };
  items.sort(bySort[params.query.sort]);
  const start = (params.query.page - 1) * params.query.limit;
  return { items: items.slice(start, start + params.query.limit), total: items.length };
}

/** Total stored bytes (original + variants) for one owner, for quota reporting. */
export function sumOwnerBytes(ownerId: string): number {
  const rows = getDatabase()
    .prepare('SELECT size_bytes, sizes_json FROM media_items WHERE owner_id = ? AND deleted_at IS NULL')
    .all(ownerId) as Array<{ size_bytes: number; sizes_json: string }>;
  let total = 0;
  for (const row of rows) {
    total += row.size_bytes;
    for (const variant of Object.values(sizesFrom(row.sizes_json))) total += variant.bytes;
  }
  return total;
}

export function isMediaTrashed(id: string): boolean {
  const row = getDatabase().prepare('SELECT deleted_at FROM media_items WHERE id = ?').get(id) as
    | { deleted_at: number | null }
    | undefined;
  return row !== undefined && row.deleted_at !== null;
}

export function getMediaByIdAny(id: string): MediaItem | undefined {
  const row = getDatabase()
    .prepare(`SELECT ${MEDIA_COLUMNS} FROM media_items WHERE id = ?`)
    .get(id) as MediaRow | undefined;
  return row ? fromRow(row) : undefined;
}

export function listTrashMedia(ownerId: string | null): MediaItem[] {
  const rows = (
    ownerId === null
      ? getDatabase()
          .prepare(`SELECT ${MEDIA_COLUMNS} FROM media_items WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`)
          .all()
      : getDatabase()
          .prepare(
            `SELECT ${MEDIA_COLUMNS} FROM media_items WHERE deleted_at IS NOT NULL AND owner_id = ? ORDER BY deleted_at DESC`,
          )
          .all(ownerId)
  ) as MediaRow[];
  return rows.map(fromRow);
}

export function restoreMedia(id: string): boolean {
  const result = getDatabase()
    .prepare('UPDATE media_items SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL')
    .run(nowSeconds(), id);
  return result.changes > 0;
}

export function deleteMediaPermanently(id: string): boolean {
  const result = getDatabase().prepare('DELETE FROM media_items WHERE id = ?').run(id);
  return result.changes > 0;
}

export function listExpiredTrash(cutoff: number): Array<{ id: string; ownerId: string }> {
  const rows = getDatabase()
    .prepare('SELECT id, owner_id FROM media_items WHERE deleted_at IS NOT NULL AND deleted_at < ?')
    .all(cutoff) as Array<{ id: string; owner_id: string }>;
  return rows.map((row) => ({ id: row.id, ownerId: row.owner_id }));
}

export function getMediaById(id: string): MediaItem | undefined {
  const row = getDatabase()
    .prepare(`SELECT ${MEDIA_COLUMNS} FROM media_items WHERE id = ?`)
    .get(id) as MediaRow | undefined;
  return row && row.deleted_at === null ? fromRow(row) : undefined;
}

export function createMedia(input: {
  id: string;
  ownerId: string;
  title: string;
  kind: MediaItem['kind'];
  mimeType: string;
  sourceMimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sizes: Partial<Record<DerivedVariant, VariantSize>>;
}): MediaItem {
  const db = getDatabase();
  const now = nowSeconds();
  const id = input.id;
  db.prepare(
    `INSERT INTO media_items
       (id, owner_id, kind, title, alt_text, caption, description, source_mime_type, mime_type,
        width, height, size_bytes, sizes_json, focal_x, focal_y, revision, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, '', '', '', ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?, NULL)`,
  ).run(
    id,
    input.ownerId,
    input.kind,
    input.title,
    input.sourceMimeType,
    input.mimeType,
    input.width,
    input.height,
    input.sizeBytes,
    JSON.stringify(input.sizes),
    now,
    now,
  );
  const media = getMediaById(id);
  if (!media) throw new Error('Created media item could not be re-read');
  return media;
}

export type UpdateMediaResult =
  | { status: 'updated'; media: MediaItem }
  | { status: 'stale'; current: MediaItem }
  | { status: 'not-found' };

export function updateMedia(id: string, input: MediaUpdateInput): UpdateMediaResult {
  const apply = getDatabase().transaction((mediaId: string, patch: MediaUpdateInput): UpdateMediaResult => {
    const current = getMediaById(mediaId);
    if (!current) return { status: 'not-found' };
    if (current.revision !== patch.revision) return { status: 'stale', current };
    getDatabase()
      .prepare(
        `UPDATE media_items
         SET title = ?, alt_text = ?, caption = ?, description = ?, focal_x = ?, focal_y = ?,
             revision = revision + 1, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(
        patch.title ?? current.title,
        patch.altText ?? current.altText,
        patch.caption ?? current.caption,
        patch.description ?? current.description,
        patch.focalX === undefined ? current.focalX : patch.focalX,
        patch.focalY === undefined ? current.focalY : patch.focalY,
        nowSeconds(),
        mediaId,
      );
    const media = getMediaById(mediaId);
    if (!media) throw new Error('Updated media item could not be re-read');
    return { status: 'updated', media };
  });
  return apply(id, input);
}

export function updateMediaFile(
  id: string,
  input: {
    sourceMimeType: string;
    mimeType: string;
    width: number;
    height: number;
    sizeBytes: number;
    sizes: Partial<Record<DerivedVariant, VariantSize>>;
  },
): MediaItem | undefined {
  const changes = getDatabase()
    .prepare(
      `UPDATE media_items
       SET source_mime_type = ?, mime_type = ?, width = ?, height = ?, size_bytes = ?, sizes_json = ?,
           revision = revision + 1, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .run(
      input.sourceMimeType,
      input.mimeType,
      input.width,
      input.height,
      input.sizeBytes,
      JSON.stringify(input.sizes),
      nowSeconds(),
      id,
    )
    .changes;
  return changes > 0 ? getMediaById(id) : undefined;
}

export function softDeleteMedia(id: string): boolean {
  return (
    getDatabase()
      .prepare('UPDATE media_items SET deleted_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(nowSeconds(), nowSeconds(), id).changes > 0
  );
}
