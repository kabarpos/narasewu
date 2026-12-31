<script setup lang="ts">
import { onUnmounted } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import AuthenticatedShell from './layouts/AuthenticatedShell.vue';
import { startLiveUpdates } from './live-updates';
import { createSettingsClient } from '../features/settings/web';

const route = useRoute();
onUnmounted(startLiveUpdates(useRouter()));

function initializeTheme(): void {
  if (typeof window === 'undefined') return;
  let savedTheme: string | null = null;
  try {
    savedTheme = window.localStorage.getItem('nara-theme');
  } catch {
    // Storage can be unavailable in hardened/private browser contexts.
  }
  const prefersDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', savedTheme ? savedTheme === 'dark' : prefersDark);
}

initializeTheme();

/** Public site settings brand the shell for first-time visitors (no saved theme): default theme mode, title, favicon. */
async function applySiteSettings(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const settings = (await createSettingsClient().getPublic()).data.settings;
    let savedTheme: string | null = null;
    try {
      savedTheme = window.localStorage.getItem('nara-theme');
    } catch {
      // Storage can be unavailable in hardened/private browser contexts.
    }
    const theme = settings['appearance.theme'];
    if (!savedTheme && typeof theme === 'string') {
      const prefersDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && prefersDark));
    }
    const title = settings['seo.title'] ?? settings['site.name'];
    if (typeof title === 'string' && title) document.title = title;
    const favicon = settings['site.favicon'];
    if (typeof favicon === 'string' && favicon) {
      let link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.append(link);
      }
      link.href = favicon;
    }
  } catch {
    // Public branding is best-effort; the defaults above already applied.
  }
}

void applySiteSettings();
</script>

<template>
  <RouterView v-slot="{ Component }">
    <AuthenticatedShell v-if="route.meta.requiresAuth && !route.meta.standaloneAuth">
      <component :is="Component" />
    </AuthenticatedShell>
    <component v-else :is="Component" />
  </RouterView>
</template>
