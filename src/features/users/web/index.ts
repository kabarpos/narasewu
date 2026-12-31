import { defineAsyncComponent } from 'vue';

export { createUsersClient, type UsersClient, type UsersClientOptions } from './client';
export { usersAccess, type UsersAccess } from '../contract';
export type {
  UsersPasswordChange,
  UsersPasswordChangeResult,
  UsersWebCsrf,
  UsersWebHost,
  UsersWebRole,
  UsersWebSessionUser,
} from './host';
export const ProfilePage = defineAsyncComponent(() => import('./pages/ProfilePage.vue'));
export const UsersPage = defineAsyncComponent(() => import('./pages/UsersPage.vue'));
