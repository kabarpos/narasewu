import type { RouteRecordRaw } from 'vue-router';
import { MediaLibraryPage, mediaAccess, type MediaWebHost } from '../../features/media/web';
import { csrfHeaders, ensureCsrfToken, useAuthSession } from '../../features/auth/web';

// Application-owned Auth adapter and route placement for Media.
const access = mediaAccess('media');

export const mediaWebHost: MediaWebHost = {
  csrf: {
    headers: (extra) => csrfHeaders(extra),
    ensureToken: () => ensureCsrfToken(),
  },
  get canManageAll() {
    return useAuthSession().allows(access.manageAll);
  },
};

export default [
  {
    path: '/manage/media',
    name: 'media-library',
    component: MediaLibraryPage,
    props: { host: mediaWebHost },
    meta: { requiresAuth: true, requiresAccess: access.view, nav: { label: 'Media' } },
  },
] satisfies RouteRecordRaw[];
