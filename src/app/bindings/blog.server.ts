import type { Hono } from 'hono';
import { BLOG_ACTIVITY, BLOG_PERMISSIONS, BLOG_ROUTE_POLICIES, blogAccess, createBlogRoutes, type BlogServerHost } from '../../features/blog';
import { declareRoutePolicies, type ActivityReporter } from '../../shared/security';
import {
  declarePermissions,
  findAccountById,
  getCurrentUser,
  isAllowed,
  SESSION_COOKIE_NAME,
} from '../../features/auth';
import { publicPageCache } from '../public-cache';
import { getMediaById, mediaAccess } from '../../features/media';
import { listPublicSettings } from '../../features/settings';
import { promoteDueScheduledPosts } from '../../features/blog';

// Auth owns the permission rows; it writes the blog permissions at startup.
declarePermissions('blog', BLOG_PERMISSIONS);

/**
 * Application-owned Auth adapter for Blog: Auth supplies identity and RBAC,
 * Blog enforces the rules its routes declare.
 */
export default function composeBlogServer(app: Hono, activity?: ActivityReporter): void {
  const recordActivity = activity ? activity.declare('blog', BLOG_ACTIVITY) : undefined;
  const blogServerHost: BlogServerHost = {
    sessionCookieName: SESSION_COOKIE_NAME,
    resolveActor: (sessionToken) => {
      const user = getCurrentUser(sessionToken);
      return user ? { id: user.id } : undefined;
    },
    access: blogAccess('blog'),
    allows: (actorId, rule) => isAllowed(actorId, rule),
    onPostChanged: (slug) => publicPageCache.invalidateBlog(slug),
    resolveAuthorName: (authorId) => findAccountById(authorId)?.name ?? null,
    isEnabled: () => listPublicSettings()['modules.blog_enabled'] !== false,
    coverMediaAvailable: (mediaId, actorId) => {
      const media = getMediaById(mediaId);
      if (!media) return false;
      return media.ownerId === actorId || isAllowed(actorId, mediaAccess('media').manageAll);
    },
    ...(recordActivity ? { recordActivity } : {}),
  };

  // Scheduled posts flip to published within a minute of their time even when
  // nobody reads the blog; reads also promote lazily, so this only warms caches.
  const promotionTimer = setInterval(() => {
    try {
      for (const slug of promoteDueScheduledPosts()) blogServerHost.onPostChanged?.(slug);
    } catch {
      // The next tick (or the next read) retries.
    }
  }, 60_000);
  promotionTimer.unref?.();

  declareRoutePolicies(app, '/api/blog', BLOG_ROUTE_POLICIES);
  app.route('/api/blog', createBlogRoutes(blogServerHost));
}
