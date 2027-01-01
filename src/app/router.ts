import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
  type RouterScrollBehavior,
} from 'vue-router';
import {
  ChangePasswordPage,
  LoginPage,
  RegisterPage,
  rolesAccess,
  RolesPage,
  SecurityPage,
  useAuthSession,
} from '../features/auth/web';
import activityWebRoutes from './bindings/activity.web';
import settingsWebRoutes from './bindings/settings.web';
import blogWebRoutes from './bindings/blog.web';
import mediaWebRoutes from './bindings/media.web';
import { enabledModules, loadEnabledModules } from './modules';
import usersWebRoutes from './bindings/users.web';
import HomePage from './pages/HomePage.vue';
import { canEnter } from './navigation';

export const appRoutes = [
  {
    path: '/',
    name: 'home',
    component: HomePage,
  },
  {
    path: '/login',
    name: 'login',
    component: LoginPage,
    meta: { guestOnly: true },
  },
  {
    path: '/register',
    name: 'register',
    component: RegisterPage,
    meta: { guestOnly: true },
  },
  {
    path: '/dashboard',
    name: 'dashboard',
    component: () => import('./pages/DashboardPage.vue'),
    meta: { requiresAuth: true, nav: { label: 'Dashboard' } },
  },
  {
    path: '/change-password',
    name: 'change-password',
    component: ChangePasswordPage,
    meta: { requiresAuth: true, standaloneAuth: true },
  },
  // Routes with meta.nav appear in the shell's navigation in this order.
  ...usersWebRoutes,
  {
    path: '/roles',
    name: 'roles',
    component: RolesPage,
    meta: { requiresAuth: true, requiresAccess: rolesAccess('view'), nav: { label: 'Roles' } },
  },
  ...activityWebRoutes,
  ...settingsWebRoutes,
  ...blogWebRoutes,
  ...mediaWebRoutes,
  {
    path: '/security',
    name: 'security',
    component: SecurityPage,
    meta: { requiresAuth: true, nav: { label: 'Security' } },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('./pages/NotFoundPage.vue'),
  },
] satisfies RouteRecordRaw[];

export const appScrollBehavior: RouterScrollBehavior = (to, _from, savedPosition) => {
  if (savedPosition) return savedPosition;
  if (to.hash) return { el: to.hash };
  return { top: 0 };
};

const authSession = useAuthSession();

/** One router for both runtimes: memory history on the server (SSR public routes), web history in the browser. The session guard runs only in the browser; the server renders public routes and leaves app routes to the SPA. */
export function createAppRouter(server = false) {
  const router = createRouter({
    history: server ? createMemoryHistory() : createWebHistory(),
    routes: appRoutes,
    scrollBehavior: appScrollBehavior,
  });

  router.beforeEach(async (to) => {
    if (server) return true;
    try {
      // Protected and guest-only destinations need a fresh server decision so
      // revoked/expired sessions and permission changes take effect on the next
      // navigation. Public pages only need the one-time bootstrap.
      if (to.meta.requiresAuth || to.meta.guestOnly) await authSession.refresh();
      else void authSession.load().catch(() => undefined);
    } catch {
      // A transient server/network failure must not erase a previously valid
      // browser session. If no authenticated state has ever been established,
      // cancel protected navigation rather than converting uncertainty into a
      // logout redirect.
      if (to.meta.requiresAuth && !authSession.isAuthenticated.value) return false;
    }

    if (to.meta.requiresAuth && !authSession.isAuthenticated.value) {
      return {
        name: 'login',
        query: { redirect: to.fullPath },
      };
    }

    if (
      authSession.isAuthenticated.value &&
      authSession.user.value?.mustChangePassword === true &&
      to.name !== 'change-password'
    ) {
      return { name: 'change-password' };
    }
    if (!canEnter(to.meta, authSession.allows)) {
      return { name: 'dashboard' };
    }

  if (to.meta.guestOnly && authSession.isAuthenticated.value) {
    return { name: 'dashboard' };
  }

  if (to.meta.module) {
    await loadEnabledModules();
    if (!enabledModules.value.has(to.meta.module)) {
      return to.meta.requiresAuth ? { name: 'dashboard' } : { name: 'home' };
    }
  }

  return true;
  });

  return router;
}

// On the server this module is imported by the SSR bundle: web history would
// touch `window` at import time, so the default instance is memory-based there.
const router = createAppRouter(typeof window === 'undefined');

export default router;
