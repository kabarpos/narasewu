import { defineAsyncComponent } from 'vue';

export { createActivityClient } from './client';
export { activityAccess, type ActivityAccess } from '../contract';
export type { ActivityClient } from './client';
export const ActivityPage = defineAsyncComponent(() => import('./pages/ActivityPage.vue'));
