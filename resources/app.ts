import './index.css';
import { createApp, createSSRApp } from 'vue';
import App from '../src/app/App.vue';
import router from '../src/app/router';

// Pages the server rendered for public routes arrive with
// `data-server-rendered` and their prefetched data on `window.__NARA_SSR__`;
// hydrate those instead of mounting fresh. Everything behind auth mounts
// as a plain SPA, exactly as before SSR existed.
const root = document.querySelector('#app');
if (root?.hasAttribute('data-server-rendered')) {
  const app = createSSRApp(App);
  app.use(router);
  void router.isReady().then(() => {
    app.mount('#app', true);
  });
} else {
  createApp(App).use(router).mount('#app');
}
