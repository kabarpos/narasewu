import type { SettingsAccess } from '../contract';
import type { AccessRule } from '../../../shared/security/access';

export interface SettingsServerHost {
  readonly sessionCookieName: string;
  resolveActor(sessionToken: string | undefined): { id: string } | undefined;
  /** The rule each capability requires; Settings enforces them through `allows`. */
  readonly access: SettingsAccess;
  allows(actorId: string, rule: AccessRule): boolean;
}
