import type { MediaAccess, MediaUsage } from '../contract';
import type { AccessRule } from '../../../shared/security/access';
import type { AssetStorage } from '../../../shared/storage';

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
}
