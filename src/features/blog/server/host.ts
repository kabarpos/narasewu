import type { BlogAccess, BLOG_ACTIVITY } from '../contract';
import type { AccessRule } from '../../../shared/security/access';
import type { ReportedActivity } from '../../../shared/security/activity';

/** Blog always knows who acted and on which post. */
export type BlogActivityEvent = ReportedActivity<'blog', typeof BLOG_ACTIVITY> & {
  actorId: string;
  targetId: string;
};

export interface BlogServerHost {
  readonly sessionCookieName: string;
  resolveActor(sessionToken: string | undefined): { id: string } | undefined;
  /** The rule each capability requires; Blog enforces them through `allows`. */
  readonly access: BlogAccess;
  allows(actorId: string, rule: AccessRule): boolean;
  /** Whether this actor may attach the given media as a cover (owns it, or holds media.manage-all). */
  coverMediaAvailable?(mediaId: string, actorId: string): boolean;
  /** Display name for a post author, resolved by the application binding (Auth owns accounts). */
  resolveAuthorName?(authorId: string): string | null;
  /** Whether the blog module is switched on for this install; when off, every blog route answers MODULE_DISABLED. */
  isEnabled(): boolean;
  /** Called after a successful create/update/delete so the application can drop cached public pages for the slug. */
  onPostChanged?(slug: string): void;
  /** Optional activity sink supplied by the application binding. */
  recordActivity?(event: BlogActivityEvent): void;
}
