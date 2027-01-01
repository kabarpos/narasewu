import { defineAsyncComponent } from 'vue';

export { MEDIA_PERMISSIONS, mediaAccess } from '../contract';
export type { MediaAccess } from '../contract';
export { createMediaClient, type MediaClient, type MediaClientOptions } from './client';
export type { MediaWebCsrf, MediaWebHost } from './host';
export const MediaLibraryPage = defineAsyncComponent(() => import('./pages/MediaLibraryPage.vue'));
