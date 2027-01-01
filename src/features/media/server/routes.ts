import { randomUUID } from 'node:crypto';
import { getCookie } from 'hono/cookie';
import { Hono, type Context } from 'hono';
import {
  MEDIA_FILE_TOO_LARGE,
  MEDIA_IN_USE,
  MEDIA_INVALID_FILE_TYPE,
  MEDIA_NOT_FOUND,
  MEDIA_QUOTA_EXCEEDED,
  MEDIA_STALE_REVISION,
  mediaQuerySchema,
  mediaUpdateSchema,
  mediaVariantSchema,
  type MediaDeletedSuccess,
  type MediaItem,
  type MediaItemSuccess,
  type MediaListSuccess,
  type MediaUsagesSuccess,
  type MediaVariant,
} from '../contract';
import type { MediaServerHost } from './host';
import { mediaExtensionForMime, processMediaImage, sniffMediaFile, type DerivedVariant, type ProcessedMediaImage } from './processing';
import {
  createMedia,
  deleteMediaPermanently,
  getMediaById,
  getMediaByIdAny,
  isMediaTrashed,
  listMedia,
  listTrashMedia,
  restoreMedia,
  softDeleteMedia,
  sumOwnerBytes,
  updateMedia,
  updateMediaFile,
} from './repository';
import { createGuard, jsonInput, publicRoute, queryInput, type RoutePolicy } from '../../../shared/security';

/** Uploads are sensitive writes; the 64 MiB ceiling is the transport cap, host.maxUploadBytes is the per-file limit. */
export const MEDIA_ROUTE_POLICIES = [
  { method: 'POST', path: '/', sensitive: true, bodyMaxBytes: 64 * 1024 * 1024 },
  { method: 'POST', path: '/replace', sensitive: true, bodyMaxBytes: 64 * 1024 * 1024 },
] as const satisfies readonly RoutePolicy[];

function uploadedFile(value: unknown): File | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as { arrayBuffer?: unknown; size?: unknown; type?: unknown };
  if (
    typeof candidate.arrayBuffer !== 'function' ||
    typeof candidate.size !== 'number' ||
    typeof candidate.type !== 'string'
  ) {
    return undefined;
  }
  return value as File;
}

function titleFromFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').trim().replace(/\s+/g, ' ');
  return (base || 'Untitled media').slice(0, 200);
}

function variantStorageKey(ownerId: string, mediaId: string, variant: MediaVariant, extension = 'webp'): string {
  return `media/${ownerId}/${mediaId}/${variant}.${extension}`;
}

type SizeRecord = Partial<Record<DerivedVariant, { width: number; height: number; bytes: number }>>;

export function createMediaRoutes(host: MediaServerHost) {
  const guard = createGuard(
    (context) => host.resolveActor(getCookie(context, host.sessionCookieName)),
    (actor, rule) => host.allows(actor.id, rule),
  );
  const actorFrom = (context: Context) => host.resolveActor(getCookie(context, host.sessionCookieName));

  const unauthorized = (context: Context) =>
    context.json({ success: false as const, message: 'Sign in required', code: 'UNAUTHORIZED' }, 401);

  const notFound = (context: Context) =>
    context.json({ success: false as const, message: 'Media not found', code: MEDIA_NOT_FOUND }, 404);

  const invalidFile = (
    context: Context,
    message: string,
    code: typeof MEDIA_INVALID_FILE_TYPE | typeof MEDIA_FILE_TOO_LARGE,
    status: 413 | 422,
  ) => context.json({ success: false as const, message, code }, status);

  const canManage = (actorId: string, media: MediaItem): boolean =>
    media.ownerId === actorId || host.allows(actorId, host.access.manageAll);

  type ReadResult =
    | { ok: true; file: File; image: ProcessedMediaImage }
    | { ok: true; file: File; av: { source: Buffer; kind: 'video' | 'audio'; mimeType: string } }
    | { ok: false; response: Response };

  async function readProcessedImage(context: Context, parsedBody?: Record<string, unknown>): Promise<ReadResult> {
    let file: File | undefined;
    try {
      const body = parsedBody ?? (await context.req.parseBody());
      file = uploadedFile(body.file);
    } catch {
      return { ok: false, response: invalidFile(context, 'Image file is required', MEDIA_INVALID_FILE_TYPE, 422) };
    }
    if (!file) return { ok: false, response: invalidFile(context, 'Image file is required', MEDIA_INVALID_FILE_TYPE, 422) };
    if (file.size > host.maxUploadBytes) {
      return {
        ok: false,
        response: invalidFile(context, `File too large (max ${host.maxUploadBytes} bytes)`, MEDIA_FILE_TOO_LARGE, 413),
      };
    }
    const source = Buffer.from(await file.arrayBuffer());
    const detected = sniffMediaFile(source);
    if (detected && detected.kind !== 'image') {
      return { ok: true, file, av: { source, kind: detected.kind, mimeType: detected.mimeType } };
    }
    const processed = await processMediaImage(source, file.type, host.maxUploadBytes);
    if (processed.status === 'too-large') {
      return {
        ok: false,
        response: invalidFile(context, `File too large (max ${host.maxUploadBytes} bytes)`, MEDIA_FILE_TOO_LARGE, 413),
      };
    }
    if (processed.status === 'invalid') {
      return { ok: false, response: invalidFile(context, 'Invalid image file', MEDIA_INVALID_FILE_TYPE, 422) };
    }
    return { ok: true, file, image: processed.image };
  }

  async function storeOriginalMedia(ownerId: string, mediaId: string, source: Buffer, mimeType: string): Promise<string> {
    const key = variantStorageKey(ownerId, mediaId, 'original', mediaExtensionForMime(mimeType));
    await host.assetStorage.put({ key, data: source, contentType: mimeType });
    return key;
  }

  async function storeProcessedImage(ownerId: string, mediaId: string, image: ProcessedMediaImage): Promise<SizeRecord> {
    const writes: Array<{ key: string; data: Buffer }> = [
      { key: variantStorageKey(ownerId, mediaId, 'original'), data: image.original.data },
      ...Object.entries(image.variants).map(([variant, data]) => ({
        key: variantStorageKey(ownerId, mediaId, variant as DerivedVariant),
        data: (data as { data: Buffer }).data,
      })),
    ];
    try {
      for (const write of writes) {
        await host.assetStorage.put({ key: write.key, data: write.data, contentType: 'image/webp' });
      }
    } catch (error) {
      await Promise.allSettled(writes.map((write) => host.assetStorage.delete(write.key)));
      throw error;
    }
    const sizes: SizeRecord = {};
    for (const [variant, data] of Object.entries(image.variants)) {
      const stored = data as { width: number; height: number; bytes: number };
      sizes[variant as DerivedVariant] = { width: stored.width, height: stored.height, bytes: stored.bytes };
    }
    return sizes;
  }

  return new Hono()
    .get('/', guard.allow(host.access.view), queryInput(mediaQuerySchema), (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const query = context.req.valid('query');
      const scopeAll = query.scope === 'all' && host.allows(actor.id, host.access.manageAll);
      if (query.unused === 'true') {
        const all = listMedia({ ownerId: scopeAll ? null : actor.id, query: { ...query, page: 1, limit: 100_000 } });
        const unused = all.items.filter((item) => host.listUsages(item.id).length === 0);
        const start = (query.page - 1) * query.limit;
        return context.json({
          success: true as const,
          message: 'OK',
          data: {
            items: unused.slice(start, start + query.limit),
            total: unused.length,
            page: query.page,
            limit: query.limit,
            usageBytes: sumOwnerBytes(actor.id),
            quotaBytes: host.userQuotaBytes,
          },
        } satisfies MediaListSuccess);
      }
      const result = listMedia({ ownerId: scopeAll ? null : actor.id, query });
      return context.json({
        success: true as const,
        message: 'OK',
        data: {
          items: result.items,
          total: result.total,
          page: query.page,
          limit: query.limit,
          usageBytes: sumOwnerBytes(actor.id),
          quotaBytes: host.userQuotaBytes,
        },
      } satisfies MediaListSuccess);
    })
    .post('/', guard.allow(host.access.upload), async (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const read = await readProcessedImage(context);
      if (!read.ok) return read.response;
      if (sumOwnerBytes(actor.id) + read.file.size > host.userQuotaBytes) {
        return context.json(
          { success: false as const, message: 'Storage quota exceeded', code: MEDIA_QUOTA_EXCEEDED },
          413,
        );
      }

      if ('av' in read) {
        const avMediaId = randomUUID();
        const avKey = await storeOriginalMedia(actor.id, avMediaId, read.av.source, read.av.mimeType);
        try {
          const media = createMedia({
            id: avMediaId,
            ownerId: actor.id,
            title: titleFromFilename(read.file.name),
            kind: read.av.kind,
            mimeType: read.av.mimeType,
            sourceMimeType: read.av.mimeType,
            width: 0,
            height: 0,
            sizeBytes: read.av.source.length,
            sizes: {},
          });
          host.recordActivity?.({
            action: 'media.uploaded',
            resource: 'media',
            actorId: actor.id,
            targetId: media.id,
            targetLabel: media.title,
          });
          return context.json(
            { success: true as const, message: 'Media uploaded', data: { media } } satisfies MediaItemSuccess,
            201,
          );
        } catch (error) {
          await host.assetStorage.delete(avKey).catch(() => false);
          throw error;
        }
      }
      const image = read.image;
      const mediaId = randomUUID();
      const sizes = await storeProcessedImage(actor.id, mediaId, image);
      try {
        const media = createMedia({
          id: mediaId,
          ownerId: actor.id,
          title: titleFromFilename(read.file.name),
          kind: 'image' as const,
          mimeType: 'image/webp',
          sourceMimeType: image.sourceMimeType,
          width: image.width,
          height: image.height,
          sizeBytes: image.original.bytes,
          sizes,
        });
        host.recordActivity?.({
          action: 'media.uploaded',
          resource: 'media',
          actorId: actor.id,
          targetId: media.id,
          targetLabel: media.title,
        });
        return context.json(
          { success: true as const, message: 'Media uploaded', data: { media } } satisfies MediaItemSuccess,
          201,
        );
      } catch (error) {
        await Promise.allSettled(
          [variantStorageKey(actor.id, mediaId, 'original'), ...Object.keys(sizes).map((variant) => variantStorageKey(actor.id, mediaId, variant as DerivedVariant))].map(
            (key) => host.assetStorage.delete(key),
          ),
        );
        throw error;
      }
    })
    .get('/:id/usages', guard.allow(host.access.view), (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const media = getMediaById(context.req.param('id'));
      if (!media || !canManage(actor.id, media)) return notFound(context);
      return context.json({
        success: true as const,
        message: 'OK',
        data: { usages: host.listUsages(media.id) },
      } satisfies MediaUsagesSuccess);
    })
    .post('/replace', guard.allow(host.access.upload), async (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const parsed = await context.req.parseBody().catch(() => null);
      const mediaId = typeof parsed?.id === 'string' ? parsed.id : '';
      const existing = mediaId ? getMediaById(mediaId) : undefined;
      if (!existing || !canManage(actor.id, existing)) return notFound(context);

      const read = await readProcessedImage(context, parsed as Record<string, unknown>);
      if (!read.ok) return read.response;
      if ('av' in read) {
        if (existing.kind !== read.av.kind) {
          return invalidFile(context, 'Replacement file must keep the same media kind', MEDIA_INVALID_FILE_TYPE, 422);
        }
        const newKey = await storeOriginalMedia(existing.ownerId, existing.id, read.av.source, read.av.mimeType);
        const staleKeys = ['webp', 'mp4', 'webm', 'mp3', 'ogg', 'wav', 'jpg', 'png', 'gif']
          .map((extension) => `media/${existing.ownerId}/${existing.id}/original.${extension}`)
          .filter((key) => key !== newKey);
        staleKeys.push(
          ...(['thumb', 'medium', 'large'] as const).map((variant) => variantStorageKey(existing.ownerId, existing.id, variant)),
        );
        await Promise.allSettled(staleKeys.map((key) => host.assetStorage.delete(key)));
        const media = updateMediaFile(existing.id, {
          sourceMimeType: read.av.mimeType,
          mimeType: read.av.mimeType,
          width: 0,
          height: 0,
          sizeBytes: read.av.source.length,
          sizes: {},
        });
        if (!media) return notFound(context);
        host.recordActivity?.({
          action: 'media.replaced',
          resource: 'media',
          actorId: actor.id,
          targetId: media.id,
          targetLabel: media.title,
        });
        return context.json({
          success: true as const,
          message: 'Media replaced',
          data: { media },
        } satisfies MediaItemSuccess);
      }
      if (existing.kind !== 'image') {
        return invalidFile(context, 'Replacement file must keep the same media kind', MEDIA_INVALID_FILE_TYPE, 422);
      }
      const image = read.image;
      const sizes = await storeProcessedImage(existing.ownerId, existing.id, image);
      for (const variant of ['thumb', 'medium', 'large'] as const) {
        if (!sizes[variant]) {
          await host.assetStorage.delete(variantStorageKey(existing.ownerId, existing.id, variant)).catch(() => false);
        }
      }
      const media = updateMediaFile(existing.id, {
        sourceMimeType: image.sourceMimeType,
        mimeType: 'image/webp',
        width: image.width,
        height: image.height,
        sizeBytes: image.original.bytes,
        sizes,
      });
      if (!media) return notFound(context);
      host.recordActivity?.({
        action: 'media.replaced',
        resource: 'media',
        actorId: actor.id,
        targetId: media.id,
        targetLabel: media.title,
      });
      return context.json({
        success: true as const,
        message: 'Media replaced',
        data: { media },
      } satisfies MediaItemSuccess);
    })
    .get('/:id/:variant', publicRoute, async (context) => {
      const variant = mediaVariantSchema.safeParse(context.req.param('variant'));
      const media = getMediaByIdAny(context.req.param('id'));
      if (!variant.success || !media) return notFound(context);

      // Trashed files stay previewable by their owner (trash thumbnails) but
      // never public, even if a published post once referenced them.
      const trashed = isMediaTrashed(media.id);
      const publiclyAttached = !trashed && host.isPubliclyAttached(media.id);
      if (!publiclyAttached) {
        const actor = actorFrom(context);
        if (!actor || !canManage(actor.id, media)) return notFound(context);
      }

      const storedVariant = variant.data !== 'original' && media.sizes[variant.data] ? variant.data : 'original';
      const storedKey =
        storedVariant === 'original'
          ? variantStorageKey(media.ownerId, media.id, 'original', mediaExtensionForMime(media.mimeType))
          : variantStorageKey(media.ownerId, media.id, storedVariant);
      const stored = await host.assetStorage.get(storedKey);
      if (!stored) return notFound(context);
      return new Response(Buffer.from(stored.data), {
        headers: {
          'Content-Type': media.mimeType,
          'Cache-Control': publiclyAttached ? 'public, max-age=3600' : 'private, no-store',
          'Content-Length': String(stored.size),
        },
      });
    })
    .get('/trash', guard.allow(host.access.view), (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const scopeAll = host.allows(actor.id, host.access.manageAll);
      const items = listTrashMedia(scopeAll ? null : actor.id);
      return context.json({
        success: true as const,
        message: 'OK',
        data: {
          items,
          total: items.length,
          page: 1,
          limit: Math.max(1, items.length),
          usageBytes: sumOwnerBytes(actor.id),
          quotaBytes: host.userQuotaBytes,
        },
      } satisfies MediaListSuccess);
    })
    .post('/:id/restore', guard.allow(host.access.upload), (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const media = getMediaByIdAny(context.req.param('id'));
      if (!media || !canManage(actor.id, media)) return notFound(context);
      if (!restoreMedia(media.id)) return notFound(context);
      host.recordActivity?.({
        action: 'media.restored',
        resource: 'media',
        actorId: actor.id,
        targetId: media.id,
        targetLabel: media.title,
      });
      return context.json({
        success: true as const,
        message: 'Media restored',
        data: { id: media.id },
      } satisfies MediaDeletedSuccess);
    })
    .get('/:id', guard.allow(host.access.view), (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const media = getMediaById(context.req.param('id'));
      if (!media || !canManage(actor.id, media)) return notFound(context);
      return context.json({
        success: true as const,
        message: 'OK',
        data: { media },
      } satisfies MediaItemSuccess);
    })
    .patch('/:id', guard.allow(host.access.upload), jsonInput(mediaUpdateSchema), (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const existing = getMediaById(context.req.param('id'));
      if (!existing || !canManage(actor.id, existing)) return notFound(context);
      const result = updateMedia(existing.id, context.req.valid('json'));
      if (result.status === 'stale') {
        return context.json(
          {
            success: false as const,
            message: 'Media changed since you opened it',
            code: MEDIA_STALE_REVISION,
            current: result.current,
          },
          409,
        );
      }
      if (result.status === 'not-found') return notFound(context);
      return context.json({
        success: true as const,
        message: 'Media saved',
        data: { media: result.media },
      } satisfies MediaItemSuccess);
    })
    .delete('/:id', guard.allow(host.access.upload), (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const media = getMediaById(context.req.param('id'));
      if (!media || !canManage(actor.id, media)) return notFound(context);
      if (host.listUsages(media.id).length > 0) {
        return context.json(
          { success: false as const, message: 'Media is used by existing posts', code: MEDIA_IN_USE },
          409,
        );
      }
      softDeleteMedia(media.id);
      host.recordActivity?.({
        action: 'media.deleted',
        resource: 'media',
        actorId: actor.id,
        targetId: media.id,
        targetLabel: media.title,
      });
      return context.json({
        success: true as const,
        message: 'Media deleted',
        data: { id: media.id },
      } satisfies MediaDeletedSuccess);
    })
    .delete('/:id/permanent', guard.allow(host.access.upload), async (context) => {
      const actor = actorFrom(context);
      if (!actor) return unauthorized(context);
      const media = getMediaByIdAny(context.req.param('id'));
      if (!media || !canManage(actor.id, media)) return notFound(context);
      if (!isMediaTrashed(media.id)) {
        return context.json(
          { success: false as const, message: 'Move media to trash before permanent deletion', code: 'VALIDATION_ERROR' },
          409,
        );
      }
      if (host.listUsages(media.id).length > 0) {
        return context.json(
          { success: false as const, message: 'Media is used by existing posts', code: MEDIA_IN_USE },
          409,
        );
      }
      const keys = new Set<string>([
        variantStorageKey(media.ownerId, media.id, 'original'),
        ...['mp4', 'webm', 'mp3', 'ogg', 'wav'].map((extension) => `media/${media.ownerId}/${media.id}/original.${extension}`),
        ...Object.keys(media.sizes).map((variant) => variantStorageKey(media.ownerId, media.id, variant as MediaVariant)),
        ...(['thumb', 'medium', 'large'] as MediaVariant[]).map((variant) =>
          variantStorageKey(media.ownerId, media.id, variant),
        ),
      ]);
      await Promise.allSettled([...keys].map((key) => host.assetStorage.delete(key)));
      deleteMediaPermanently(media.id);
      host.recordActivity?.({
        action: 'media.purged',
        resource: 'media',
        actorId: actor.id,
        targetId: media.id,
        targetLabel: media.title,
      });
      return context.json({
        success: true as const,
        message: 'Media deleted permanently',
        data: { id: media.id },
      } satisfies MediaDeletedSuccess);
    });
}
