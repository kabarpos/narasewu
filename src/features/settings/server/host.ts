import type { SettingsAccess } from '../contract';
import type { AccessRule } from '../../../shared/security/access';
import type { AssetStorage } from '../../../shared/storage';

export interface SettingsServerHost {
  readonly sessionCookieName: string;
  /** Branding uploads (logos, favicon, OG image) are stored through the application's asset provider. */
  readonly assetStorage: AssetStorage;
  resolveActor(sessionToken: string | undefined): { id: string } | undefined;
  /** The rule each capability requires; Settings enforces them through `allows`. */
  readonly access: SettingsAccess;
  allows(actorId: string, rule: AccessRule): boolean;
}
