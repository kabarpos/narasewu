import type { Hono } from 'hono';
import { resolve } from 'node:path';
import {
  MEDIA_ACTIVITY,
  MEDIA_PERMISSIONS,
  MEDIA_ROUTE_POLICIES,
  mediaAccess,
  createMediaRoutes,
  deleteMediaPermanently,
  listExpiredTrash,
  type MediaServerHost,
} from '../../features/media';
import { listPostsReferencingMedia, publishedPostReferencesMedia } from '../../features/blog';
import { declareRoutePolicies, type ActivityReporter } from '../../shared/security';
import { createLocalAssetStorage, type AssetStorage } from '../../shared/storage';
import { env } from '../../shared/config';
import { declarePermissions, getCurrentUser, isAllowed, SESSION_COOKIE_NAME } from '../../features/auth';

// Auth owns the permission rows; it writes media.manage_all at startup.
declarePermissions('media', MEDIA_PERMISSIONS);

/**
 * Startup sweep: permanently purge media trashed longer than the retention
 * window. Best-effort — a failure must not block boot; the next start retries.
 */
async function sweepExpiredMediaTrash(storage: AssetStorage, retentionDays: number): Promise<void> {
  try {
    const cutoff = Math.floor(Date.now() / 1000) - retentionDays * 86_400;
    for (const item of listExpiredTrash(cutoff)) {
      const keys = [
        'original.webp',
        'original.mp4',
        'original.webm',
        'original.mp3',
        'original.ogg',
        'original.wav',
        'thumb.webp',
        'medium.webp',
        'large.webp',
      ].map((file) => `media/${item.ownerId}/${item.id}/${file}`);
      await Promise.allSettled(keys.map((key) => storage.delete(key)));
      deleteMediaPermanently(item.id);
    }
  } catch {
    // Retried on the next startup.
  }
}

/**
 * Application-owned adapters for Media: Auth supplies identity and RBAC,
 * local disk supplies storage, Blog supplies the published-attachment
 * check that decides whether a file may be served publicly.
 */
export default function composeMediaServer(app: Hono, activity?: ActivityReporter): void {
  const recordActivity = activity ? activity.declare('media', MEDIA_ACTIVITY) : undefined;
  const mediaServerHost: MediaServerHost = {
    sessionCookieName: SESSION_COOKIE_NAME,
    resolveActor: (sessionToken) => {
      const user = getCurrentUser(sessionToken);
      return user ? { id: user.id } : undefined;
    },
    access: mediaAccess('media'),
    // Explicit permissions like every other Feature; repository queries
    // additionally scope rows to the owner (manage-all overrides).
    allows: (actorId, rule) => isAllowed(actorId, rule),
    assetStorage: createLocalAssetStorage({ root: resolve(process.cwd(), 'storage') }),
    get maxUploadBytes() {
      return env.MEDIA_MAX_UPLOAD_BYTES;
    },
    get userQuotaBytes() {
      return env.MEDIA_USER_QUOTA_BYTES;
    },
    isPubliclyAttached: (mediaId) => publishedPostReferencesMedia(mediaId),
    listUsages: (mediaId) => listPostsReferencingMedia(mediaId),
    trashRetentionDays: env.MEDIA_TRASH_RETENTION_DAYS,
    ...(recordActivity ? { recordActivity } : {}),
  };

  void sweepExpiredMediaTrash(mediaServerHost.assetStorage, mediaServerHost.trashRetentionDays);
  declareRoutePolicies(app, '/api/media', MEDIA_ROUTE_POLICIES);
  app.route('/api/media', createMediaRoutes(mediaServerHost));
}
