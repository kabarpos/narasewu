import { defineAsyncComponent } from 'vue';

export { ADMIN_ROLE_SLUG, AUTH_ACCOUNT_CHANGED_EVENT, changePasswordInputSchema, rolesAccess } from '../contract';
export type { ChangePasswordInput } from '../contract';
export { createAuthClient, type AuthClient } from './client';
export { createAuthSession, SESSION_ENDED_REASON, useAuthSession } from './session';
export {
  CSRF_BOOTSTRAP_PATH,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  csrfHeaders,
  ensureCsrfToken,
  readCsrfToken,
} from './csrf';
export { createAccessClient, type AccessClient } from './access-client';
export type {
  CurrentUser,
  PermissionData,
  PermissionsResponse,
  RoleData,
  RoleResponse,
  RolesResponse,
} from '../contract';
export const LoginPage = defineAsyncComponent(() => import('./pages/LoginPage.vue'));
export const RegisterPage = defineAsyncComponent(() => import('./pages/RegisterPage.vue'));
export const RolesPage = defineAsyncComponent(() => import('./pages/RolesPage.vue'));
export const ChangePasswordPage = defineAsyncComponent(() => import('./pages/ChangePasswordPage.vue'));
export const SecurityPage = defineAsyncComponent(() => import('./pages/SecurityPage.vue'));
