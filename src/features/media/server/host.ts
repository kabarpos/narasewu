import type { MediaAccess, MediaUsage, MEDIA_ACTIVITY } from '../contract';
import type { AccessRule } from '../../../shared/security/access';
import type { ReportedActivity } from '../../../shared/security/activity';
import type { AssetStorage } from '../../../shared/storage';

/** Media always knows who acted and on which item. */
export type MediaActivityEvent = ReportedActivity<'media', typeof MEDIA_ACTIVITY> & {
  actorId: string;
  targetId: string;
};

export interface MediaServerHost {
  readonly sessionCookieName: string;
  resolveActor(sessionToken: string | undefined): { id: string } | undefined;
  /** The rule the manage-all capability requires; per-user ownership is enforced in Media's queries. */
  readonly access: MediaAccess;
  allows(actorId: string, rule: AccessRule): boolean;
  readonly assetStorage: AssetStorage;
  /** Per-upload byte ceiling from the environment. */
  readonly maxUploadBytes: number;
  /** Per-user storage quota from the environment (enforced in G4; reported from G1). */
  readonly userQuotaBytes: number;
  /** Whether a published blog post already references this media, making its file public. */
  isPubliclyAttached(mediaId: string): boolean;
  /** Posts referencing this media (any status), for the library's Used-in list. */
  listUsages(mediaId: string): MediaUsage[];
  /** Days a trashed item is kept before the startup sweep purges it. */
  readonly trashRetentionDays: number;
  /** Optional activity sink supplied by the application binding. */
  recordActivity?(event: MediaActivityEvent): void;
}
