<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  Activity,
  ChevronDown,
  Circle,
  FileText,
  FolderTree,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Moon,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sun,
  Tag,
  UserRound,
  Users,
  type LucideIcon,
} from '@lucide/vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useAuthSession } from '../../features/auth/web';
import { createSettingsClient } from '../../features/settings/web';
import { navigationLinks, type NavigationLink } from '../navigation';
import { enabledModules, loadEnabledModules } from '../modules';

const authSession = useAuthSession();
const router = useRouter();
const route = useRoute();
const isLoggingOut = ref(false);
const logoutError = ref('');
const mobileOpen = ref(false);
const sidebarCollapsed = ref(false);
try {
  sidebarCollapsed.value = window.localStorage.getItem('nara-sidebar-collapsed') === 'true';
} catch {
  // Keep the expanded sidebar when storage is unavailable.
}
const collapseLabel = computed(() => (sidebarCollapsed.value ? 'Expand sidebar' : 'Collapse sidebar'));
const user = computed(() => authSession.user.value);
const links = computed(() =>
  navigationLinks(router.options.routes, authSession.allows, (key) => enabledModules.value.has(key)),
);

const NAV_ICONS: Record<string, LucideIcon> = {
  '/dashboard': LayoutDashboard,
  '/profile': UserRound,
  '/users': Users,
  '/roles': ShieldCheck,
  '/activity': Activity,
  '/settings': Settings,
  '/security': KeyRound,
  '/manage/media': ImageIcon,
  '/manage/blog': FileText,
  '/manage/blog/categories': FolderTree,
  '/manage/blog/tags': Tag,
  '/manage/blog/comments': MessageSquare,
};

function navIcon(link: { to: string }): LucideIcon {
  if (NAV_ICONS[link.to]) return NAV_ICONS[link.to];
  if (link.to.startsWith('/manage/blog') || link.to.endsWith('/blog')) return Newspaper;
  return Circle;
}

interface NavGroup {
  id: string;
  label: string;
  links: NavigationLink[];
}

type NavEntry = { type: 'link'; link: NavigationLink } | { type: 'group'; group: NavGroup };

const NAV_GROUP_ICONS: Record<string, LucideIcon> = {
  blog: Newspaper,
};

const navEntries = computed<NavEntry[]>(() => {
  const entries: NavEntry[] = [];
  const groups = new Map<string, NavGroup>();
  for (const link of links.value) {
    if (!link.parent) {
      entries.push({ type: 'link', link });
      continue;
    }
    let group = groups.get(link.parent);
    if (!group) {
      group = {
        id: link.parent,
        label: link.parent.charAt(0).toUpperCase() + link.parent.slice(1),
        links: [],
      };
      groups.set(link.parent, group);
      entries.push({ type: 'group', group });
    }
    group.links.push(link);
  }
  return entries;
});

const openGroups = ref<ReadonlySet<string>>(new Set());

function toggleGroup(id: string): void {
  const next = new Set(openGroups.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  openGroups.value = next;
}

function isGroupOpen(group: NavGroup): boolean {
  return openGroups.value.has(group.id);
}

function navGroupIcon(group: NavGroup): LucideIcon {
  return NAV_GROUP_ICONS[group.id] ?? Circle;
}

watch(
  () => route.path,
  (path) => {
    const next = new Set(openGroups.value);
    for (const entry of navEntries.value) {
      if (entry.type !== 'group') continue;
      if (entry.group.links.some((link) => path === link.to || path.startsWith(`${link.to}/`))) next.add(entry.group.id);
    }
    openGroups.value = next;
  },
  { immediate: true },
);
const homePath = computed(() => links.value[0]?.to ?? '/dashboard');
const initials = computed(() => {
  const name = user.value?.name.trim() ?? '';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'NA';
});

const isDark = ref(document.documentElement.classList.contains('dark'));
const themeLabel = computed(() => (isDark.value ? 'Use light mode' : 'Use dark mode'));
const lightLogo = ref('/nara.png');
const darkLogo = ref('/nara.png');
const logoSrc = computed(() => (isDark.value ? darkLogo.value : lightLogo.value));

function toggleSidebar(): void {
  sidebarCollapsed.value = !sidebarCollapsed.value;
  try {
    window.localStorage.setItem('nara-sidebar-collapsed', sidebarCollapsed.value ? 'true' : 'false');
  } catch {
    // Keep the current sidebar width even when storage is unavailable.
  }
}

function toggleTheme(): void {
  isDark.value = !isDark.value;
  document.documentElement.classList.toggle('dark', isDark.value);
  try {
    window.localStorage.setItem('nara-theme', isDark.value ? 'dark' : 'light');
  } catch {
    // Keep the current visual preference even when storage is unavailable.
  }
}

onMounted(() => {
  void loadEnabledModules();
  isDark.value = document.documentElement.classList.contains('dark');
  void createSettingsClient()
    .getPublic()
    .then((response) => {
      const light = response.data.settings['site.logo_light'];
      const dark = response.data.settings['site.logo_dark'];
      if (typeof light === 'string' && light) lightLogo.value = light;
      if (typeof dark === 'string' && dark) darkLogo.value = dark;
    })
    .catch(() => {
      // Keep the bundled default logo when public settings are unavailable.
    });
});

watch(
  () => route.fullPath,
  () => {
    mobileOpen.value = false;
  },
);

async function logout(): Promise<void> {
  if (isLoggingOut.value) return;

  isLoggingOut.value = true;
  logoutError.value = '';
  try {
    const response = await authSession.logout();
    if (!response.success) {
      logoutError.value = response.message;
      return;
    }
    await router.replace({ name: 'login' });
  } catch (error) {
    console.error(error);
    logoutError.value = 'Unable to sign out';
  } finally {
    isLoggingOut.value = false;
  }
}
</script>

<template>
  <div class="admin-shell">
    <aside id="admin-sidebar" class="admin-sidebar" :class="{ 'is-open': mobileOpen, 'is-collapsed': sidebarCollapsed }">
      <RouterLink :to="homePath" class="admin-brand" aria-label="Nara dashboard">
        <img :src="logoSrc" alt="" width="30" height="30" class="admin-brand-logo" />
        <span class="admin-brand-word">nara<span class="admin-brand-dot">.</span></span>
      </RouterLink>
      <div class="admin-brand-divider" aria-hidden="true"></div>

      <nav class="admin-nav" aria-label="Application navigation">
        <template v-for="entry in navEntries" :key="entry.type === 'link' ? entry.link.to : entry.group.id">
          <RouterLink
            v-if="entry.type === 'link'"
            :to="entry.link.to"
            class="admin-nav-link"
            active-class="admin-nav-link--active"
            :aria-label="sidebarCollapsed ? entry.link.label : undefined"
            :title="sidebarCollapsed ? entry.link.label : undefined"
            @click="mobileOpen = false"
          >
            <component :is="navIcon(entry.link)" class="admin-nav-icon" aria-hidden="true" />
            <span class="admin-nav-label">{{ entry.link.label }}</span>
          </RouterLink>
          <template v-else>
            <button
              type="button"
              class="admin-nav-link admin-nav-group"
              :aria-expanded="isGroupOpen(entry.group)"
              :aria-label="sidebarCollapsed ? entry.group.label : undefined"
              :title="sidebarCollapsed ? entry.group.label : undefined"
              @click="toggleGroup(entry.group.id)"
            >
              <component :is="navGroupIcon(entry.group)" class="admin-nav-icon" aria-hidden="true" />
              <span class="admin-nav-label">{{ entry.group.label }}</span>
              <ChevronDown
                v-if="!sidebarCollapsed"
                class="admin-nav-chevron"
                :class="{ 'is-open': isGroupOpen(entry.group) }"
                aria-hidden="true"
              />
            </button>
            <div v-if="isGroupOpen(entry.group) && !sidebarCollapsed" class="admin-nav-children">
              <RouterLink
                v-for="link in entry.group.links"
                :key="link.to"
                :to="link.to"
                class="admin-nav-link admin-nav-child"
                active-class="admin-nav-link--active"
                @click="mobileOpen = false"
              >
                <component :is="navIcon(link)" class="admin-nav-icon" aria-hidden="true" />
                <span class="admin-nav-label">{{ link.label }}</span>
              </RouterLink>
            </div>
          </template>
        </template>
      </nav>

      <div class="admin-foot">
        <RouterLink to="/profile" class="admin-user" :aria-label="`Open profile for ${user?.name ?? 'your account'}`" @click="mobileOpen = false">
          <span class="admin-avatar">
            <img v-if="user?.avatar" :src="user.avatar" :alt="`${user.name} avatar`" />
            <span v-else>{{ initials }}</span>
          </span>
          <span class="admin-user-meta">
            <strong>{{ user?.name }}</strong>
            <small>{{ user?.email }}</small>
          </span>
          <svg class="admin-user-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </RouterLink>

        <div class="admin-foot-divider" aria-hidden="true"></div>

        <div class="admin-foot-actions">
          <button type="button" class="admin-foot-btn admin-collapse-btn" :aria-label="collapseLabel" :title="collapseLabel" :aria-expanded="!sidebarCollapsed" aria-controls="admin-sidebar" @click="toggleSidebar">
            <PanelLeftOpen v-if="sidebarCollapsed" class="admin-foot-icon" aria-hidden="true" />
            <PanelLeftClose v-else class="admin-foot-icon" aria-hidden="true" />
          </button>

          <button type="button" class="admin-foot-btn" :aria-label="themeLabel" :title="themeLabel" @click="toggleTheme">
            <Sun v-if="isDark" class="admin-foot-icon" aria-hidden="true" />
            <Moon v-else class="admin-foot-icon" aria-hidden="true" />
          </button>

          <button type="button" class="admin-foot-btn admin-foot-btn--danger" aria-label="Logout" title="Logout" :disabled="isLoggingOut" @click="logout">
            <LogOut class="admin-foot-icon" aria-hidden="true" />
          </button>
        </div>

        <p v-if="logoutError" role="alert" class="admin-logout-error">{{ logoutError }}</p>
      </div>
    </aside>

    <div v-if="mobileOpen" class="admin-backdrop" aria-hidden="true" @click="mobileOpen = false"></div>

    <div class="admin-main">
      <header class="admin-topbar">
        <button type="button" class="admin-menu-btn" aria-label="Open navigation" :aria-expanded="mobileOpen" aria-controls="admin-sidebar" @click="mobileOpen = true">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5h18v2H3Zm0 6h18v2H3Zm0 6h18v2H3Z" /></svg>
        </button>
        <span class="admin-topbar-brand">
          <img :src="logoSrc" alt="" width="26" height="26" class="admin-brand-logo" />
          <span class="admin-brand-word">nara<span class="admin-brand-dot">.</span></span>
        </span>
        <RouterLink to="/profile" class="admin-avatar admin-avatar--sm" :aria-label="`Open profile for ${user?.name ?? 'your account'}`">
          <img v-if="user?.avatar" :src="user.avatar" :alt="`${user.name} avatar`" />
          <span v-else>{{ initials }}</span>
        </RouterLink>
      </header>

      <slot />
    </div>
  </div>
</template>

<style scoped>
.admin-shell {
  display: flex;
  min-height: 100dvh;
  background: var(--nara-bg);
  color: var(--nara-fg);
  font-family: 'Geist', system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.admin-sidebar {
  position: sticky;
  top: 0;
  display: flex;
  flex: none;
  flex-direction: column;
  width: 264px;
  height: 100dvh;
  padding: 22px 16px 16px;
  border-right: 1px solid var(--nara-line);
  background: var(--nara-surface);
  transition: width 0.2s cubic-bezier(0.2, 0.7, 0.2, 1);
}
.admin-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 2px 10px 18px;
  color: var(--nara-fg);
  text-decoration: none;
}
.admin-brand-logo { width: 30px; height: 30px; border-radius: 18px; object-fit: cover; }
.admin-brand-divider { margin: 0 -16px 14px; border-top: 1px solid var(--nara-line); }
.admin-brand-word { font-size: 22px; font-weight: 600; line-height: 1; letter-spacing: -0.045em; }
.admin-brand-dot { color: var(--nara-faint); }
.admin-nav { display: flex; flex-direction: column; gap: 4px; }
.admin-nav-link {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 14px;
  border-radius: 18px;
  color: var(--nara-muted);
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.admin-nav-link:hover { background: var(--nara-surface-soft); color: var(--nara-fg); }
.admin-nav-link:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
.admin-nav-link--active { background: var(--nara-ink); color: var(--nara-ink-fg); }
.admin-nav-link--active:hover { background: var(--nara-ink); color: var(--nara-ink-fg); }
.admin-nav-icon { width: 18px; height: 18px; flex: none; }
.admin-nav-group { width: 100%; border: 0; background: transparent; font: inherit; text-align: left; cursor: pointer; }
.admin-nav-chevron { width: 15px; height: 15px; margin-left: auto; color: var(--nara-faint); transition: transform 0.15s ease; }
.admin-nav-chevron.is-open { transform: rotate(180deg); }
.admin-nav-children {
  display: flex; flex-direction: column; gap: 2px;
  margin: 2px 0 6px 24px; padding-left: 12px;
  border-left: 1px solid var(--nara-line);
}
.admin-nav-child { padding: 8px 12px; font-size: 13.5px; }
.admin-foot {
  display: flex;
  flex-direction: column;
  margin-top: auto;
  padding: 6px;
  border: 1px solid var(--nara-line);
  border-radius: 18px;
  background: var(--nara-surface-soft);
}
.admin-user {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 12px;
  color: var(--nara-fg);
  text-decoration: none;
  transition: background-color 0.15s ease;
}
.admin-user:hover { background: var(--nara-surface); }
.admin-user:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
.admin-avatar {
  display: inline-flex;
  flex: none;
  width: 36px;
  height: 36px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid var(--nara-line-strong);
  border-radius: 999px;
  background: var(--nara-ink);
  color: var(--nara-ink-fg);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.admin-avatar img { width: 100%; height: 100%; object-fit: cover; }
.admin-avatar--sm { width: 34px; height: 34px; font-size: 12px; text-decoration: none; }
.admin-user-meta { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 1px; }
.admin-user-meta strong { overflow: hidden; font-size: 13px; font-weight: 600; line-height: 1.3; letter-spacing: -0.01em; text-overflow: ellipsis; white-space: nowrap; }
.admin-user-meta small { overflow: hidden; color: var(--nara-muted); font-size: 12px; line-height: 1.3; text-overflow: ellipsis; white-space: nowrap; }
.admin-user-chevron { width: 16px; height: 16px; flex: none; color: var(--nara-faint); }
.admin-foot-divider { height: 1px; margin: 4px 10px; background: var(--nara-line-strong); }
.admin-foot-actions { display: flex; gap: 8px; padding: 6px 10px 8px; }
.admin-foot-btn {
  display: inline-flex;
  flex: 1;
  height: 40px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--nara-line);
  border-radius: 11px;
  background: var(--nara-surface);
  color: var(--nara-muted);
  font: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.admin-foot-btn svg { width: 17px; height: 17px; }
.admin-foot-btn:hover { border-color: var(--nara-line-strong); color: var(--nara-fg); }
.admin-foot-btn:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
.admin-foot-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.admin-foot-btn--danger:hover { border-color: color-mix(in srgb, var(--nara-danger) 35%, transparent); background: color-mix(in srgb, var(--nara-danger) 10%, transparent); color: var(--nara-danger); }
.admin-logout-error { padding: 6px 10px 4px; color: var(--nara-danger); font-size: 12px; line-height: 1.45; }
@media (min-width: 1024px) {
  .admin-sidebar.is-collapsed { width: 76px; padding: 22px 10px 16px; }
  .admin-sidebar.is-collapsed .admin-brand { justify-content: center; padding: 2px 0 18px; }
  .admin-sidebar.is-collapsed .admin-brand-word { display: none; }
  .admin-sidebar.is-collapsed .admin-nav-link { justify-content: center; height: 44px; padding: 0; }
  .admin-sidebar.is-collapsed .admin-nav-label { display: none; }
  .admin-sidebar.is-collapsed .admin-nav-icon { width: 20px; height: 20px; }
  .admin-sidebar.is-collapsed .admin-user { justify-content: center; padding: 8px 0; }
  .admin-sidebar.is-collapsed .admin-user-meta,
  .admin-sidebar.is-collapsed .admin-user-chevron { display: none; }
  .admin-sidebar.is-collapsed .admin-foot { padding: 6px 2px 4px; border: 0; background: transparent; }
  .admin-sidebar.is-collapsed .admin-foot-divider { margin: 4px 6px; }
  .admin-sidebar.is-collapsed .admin-foot-actions { flex-direction: column; align-items: center; gap: 4px; padding: 6px 0 4px; }
  .admin-sidebar.is-collapsed .admin-foot-btn { flex: none; width: 40px; height: 40px; border-color: transparent; background: transparent; }
  .admin-sidebar.is-collapsed .admin-foot-btn:hover { background: var(--nara-surface-soft); }
  .admin-sidebar.is-collapsed .admin-foot-btn--danger:hover { background: color-mix(in srgb, var(--nara-danger) 10%, transparent); }
  .admin-sidebar.is-collapsed .admin-logout-error { padding: 6px 2px 4px; text-align: center; overflow-wrap: anywhere; }
}
.admin-main { display: flex; min-width: 0; flex: 1; flex-direction: column; }
.admin-topbar { display: none; }
.admin-backdrop { display: none; }
@media (max-width: 1023px) {
  .admin-sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 60;
    transform: translateX(-105%);
    transition: transform 0.2s cubic-bezier(0.2, 0.7, 0.2, 1);
    box-shadow: var(--nara-shadow-lift);
  }
  .admin-sidebar.is-open { transform: translateX(0); }
  .admin-collapse-btn { display: none; }
  .admin-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: block;
    background: rgba(10, 10, 10, 0.45);
  }
  .admin-topbar {
    position: sticky;
    top: 0;
    z-index: 40;
    display: flex;
    height: 60px;
    align-items: center;
    gap: 12px;
    padding: 0 16px;
    border-bottom: 1px solid var(--nara-line);
    background: color-mix(in srgb, var(--nara-surface) 88%, transparent);
    backdrop-filter: blur(12px);
  }
  .admin-menu-btn {
    display: inline-flex;
    width: 40px;
    height: 40px;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--nara-line);
    border-radius: 18px;
    background: var(--nara-surface);
    color: var(--nara-fg);
    cursor: pointer;
  }
  .admin-menu-btn svg { width: 20px; height: 20px; }
  .admin-menu-btn:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
  .admin-topbar-brand { display: inline-flex; align-items: center; gap: 8px; margin-right: auto; }
  .admin-topbar-brand .admin-brand-logo { width: 26px; height: 26px; }
  .admin-topbar-brand .admin-brand-word { font-size: 19px; }
}
</style>
