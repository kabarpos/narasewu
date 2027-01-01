import type { Hono } from 'hono';
import { BLOG_PERMISSIONS, BLOG_ROUTE_POLICIES, blogAccess, createBlogRoutes, type BlogServerHost } from '../../features/blog';
import { declareRoutePolicies } from '../../shared/security';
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

// Auth owns the permission rows; it writes blog.view/create/edit/delete at startup.
declarePermissions('blog', BLOG_PERMISSIONS);

/**
 * Application-owned Auth adapter for Blog: Auth supplies identity and RBAC,
 * Blog enforces the rules its routes declare.
 */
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
};

const blogRoutes = createBlogRoutes(blogServerHost);

export default function composeBlogServer(app: Hono): void {
  declareRoutePolicies(app, '/api/blog', BLOG_ROUTE_POLICIES);
  app.route('/api/blog', blogRoutes);
}
