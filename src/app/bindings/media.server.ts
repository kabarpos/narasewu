import type { Hono } from 'hono';
import { resolve } from 'node:path';
import {
  MEDIA_PERMISSIONS,
  MEDIA_ROUTE_POLICIES,
  mediaAccess,
  createMediaRoutes,
  type MediaServerHost,
} from '../../features/media';
import { listPostsReferencingMedia, publishedPostReferencesMedia } from '../../features/blog';
import { declareRoutePolicies } from '../../shared/security';
import { createLocalAssetStorage } from '../../shared/storage';
import { env } from '../../shared/config';
import { declarePermissions, getCurrentUser, isAllowed, SESSION_COOKIE_NAME } from '../../features/auth';

// Auth owns the permission rows; it writes media.manage_all at startup.
declarePermissions('media', MEDIA_PERMISSIONS);

/**
 * Application-owned adapters for Media: Auth supplies identity and RBAC,
 * local disk supplies storage, Blog supplies the published-attachment
 * check that decides whether a file may be served publicly.
 */
const mediaServerHost: MediaServerHost = {
  sessionCookieName: SESSION_COOKIE_NAME,
  resolveActor: (sessionToken) => {
    const user = getCurrentUser(sessionToken);
    return user ? { id: user.id } : undefined;
  },
  access: mediaAccess('media'),
  // Own-library actions (view/upload) are implicit for every signed-in
  // account — repository queries scope rows to the owner regardless of
  // role grants; manage-all stays a real, assignable permission.
  allows: (actorId, rule) =>
    ('permission' in rule && (rule.permission === 'media.view' || rule.permission === 'media.upload')) ||
    isAllowed(actorId, rule),
  assetStorage: createLocalAssetStorage({ root: resolve(process.cwd(), 'storage') }),
  maxUploadBytes: env.MEDIA_MAX_UPLOAD_BYTES,
  userQuotaBytes: env.MEDIA_USER_QUOTA_BYTES,
  isPubliclyAttached: (mediaId) => publishedPostReferencesMedia(mediaId),
  listUsages: (mediaId) => listPostsReferencingMedia(mediaId),
};

const mediaRoutes = createMediaRoutes(mediaServerHost);

export default function composeMediaServer(app: Hono): void {
  declareRoutePolicies(app, '/api/media', MEDIA_ROUTE_POLICIES);
  app.route('/api/media', mediaRoutes);
}
