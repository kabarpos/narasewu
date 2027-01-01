<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ChevronDown } from '@lucide/vue';
import type { BlogCategory, BlogTag } from '../../contract';
import { createBlogClient } from '../client';
import type { BlogWebHost } from '../host';

const props = defineProps<{ host: BlogWebHost; kind: 'category' | 'tag' }>();
const client = createBlogClient({ csrf: props.host.csrf });

const availableCategories = ref<BlogCategory[]>([]);
const availableTags = ref<BlogTag[]>([]);

const isCategory = computed(() => props.kind === 'category');
const pageTitle = computed(() => (isCategory.value ? 'Categories' : 'Tags'));
const items = computed(() => (isCategory.value ? availableCategories.value : availableTags.value));
const emptyText = computed(() =>
  isCategory.value ? 'No categories yet. Create the first one above.' : 'No tags yet. Create the first one above.',
);

const taxForm = reactive({
  name: '',
  slug: '',
  description: '',
  editingId: null as string | null,
  revision: 1,
});
const taxError = ref('');
const formOpen = ref(false);

watch(
  () => props.kind,
  () => {
    resetTaxForm();
  },
);

function resetTaxForm(): void {
  taxForm.name = '';
  taxForm.slug = '';
  taxForm.description = '';
  taxForm.editingId = null;
  taxForm.revision = 1;
  taxError.value = '';
  formOpen.value = false;
}

function startTaxEdit(item: BlogCategory | BlogTag): void {
  formOpen.value = true;
  taxForm.name = item.name;
  taxForm.slug = item.slug;
  taxForm.description = item.description;
  taxForm.editingId = item.id;
  taxForm.revision = item.revision;
  taxError.value = '';
}

async function loadTaxonomies(): Promise<void> {
  const [categoriesResponse, tagsResponse] = await Promise.all([
    client.listAdminCategories().catch(() => null),
    client.listAdminTags().catch(() => null),
  ]);
  if (categoriesResponse?.success) availableCategories.value = categoriesResponse.data.categories;
  if (tagsResponse?.success) availableTags.value = tagsResponse.data.tags;
}

async function saveTaxonomy(): Promise<void> {
  taxError.value = '';
  if (!taxForm.name.trim()) {
    taxError.value = 'Name is required.';
    return;
  }
  const input = {
    name: taxForm.name.trim(),
    slug: taxForm.slug.trim() || undefined,
    description: taxForm.description.trim(),
  };
  const response = isCategory.value
    ? taxForm.editingId
      ? await client.updateCategory(taxForm.editingId, { ...input, revision: taxForm.revision })
      : await client.createCategory(input)
    : taxForm.editingId
      ? await client.updateTag(taxForm.editingId, { ...input, revision: taxForm.revision })
      : await client.createTag(input);
  if (!response.success) {
    if ('current' in response) {
      taxError.value = 'This entry changed since you opened it. Reloaded the latest values.';
      await loadTaxonomies();
      const fresh = items.value.find((entry) => entry.id === taxForm.editingId);
      if (fresh) startTaxEdit(fresh);
    } else {
      taxError.value = response.message;
    }
    return;
  }
  resetTaxForm();
  await loadTaxonomies();
}

async function deleteTaxonomy(item: BlogCategory | BlogTag): Promise<void> {
  if (!window.confirm(`Delete "${item.name}"? Posts keep their content, only the link is removed.`)) return;
  const response = isCategory.value ? await client.deleteCategory(item.id) : await client.deleteTag(item.id);
  if (!response.success) {
    taxError.value = response.message;
    return;
  }
  if (taxForm.editingId === item.id) resetTaxForm();
  await loadTaxonomies();
}

onMounted(() => {
  void loadTaxonomies();
});
</script>

<template>
  <main class="nara-page blog-taxonomy">
    <div class="nara-page-inner">
      <div class="blog-admin-head">
        <div>
          <h1 class="nara-title">{{ pageTitle }}</h1>
          <p class="blog-admin-sub">{{ items.length }} {{ items.length === 1 ? (isCategory ? 'category' : 'tag') : isCategory ? 'categories' : 'tags' }}</p>
        </div>
      </div>

      <section class="blog-panel" :aria-label="`Create ${isCategory ? 'category' : 'tag'}`">
        <button
          type="button"
          class="blog-tax-headtoggle"
          :aria-expanded="formOpen"
          @click="formOpen = !formOpen"
        >
          <span class="blog-tax-headtitle">{{ taxForm.editingId ? `Edit ${isCategory ? 'category' : 'tag'}` : `New ${isCategory ? 'category' : 'tag'}` }}</span>
          <ChevronDown class="blog-tax-chevron" :class="{ 'is-open': formOpen }" aria-hidden="true" />
        </button>
        <p v-if="taxError" role="alert" class="blog-error">{{ taxError }}</p>
        <form v-if="formOpen" class="blog-form" @submit.prevent="saveTaxonomy">
          <div class="blog-form-row3">
            <label>
              <span>Name</span>
              <input v-model="taxForm.name" type="text" maxlength="80" required>
            </label>
            <label>
              <span>Slug (optional)</span>
              <input v-model="taxForm.slug" type="text" maxlength="80" placeholder="Auto from name">
            </label>
            <label>
              <span>Description (optional)</span>
              <input v-model="taxForm.description" type="text" maxlength="500">
            </label>
          </div>
          <div class="blog-form-actions">
            <button type="submit" class="blog-btn blog-btn--primary">
              {{ taxForm.editingId ? 'Save changes' : isCategory ? 'Create category' : 'Create tag' }}
            </button>
            <button v-if="taxForm.editingId" type="button" class="blog-btn" @click="resetTaxForm">Cancel edit</button>
          </div>
        </form>
      </section>

      <section class="blog-panel" :aria-label="pageTitle">
        <h2>{{ pageTitle }}</h2>
        <p v-if="items.length === 0" class="blog-muted">{{ emptyText }}</p>
        <ul v-else class="blog-tax-list">
          <li v-for="item in items" :key="item.id">
            <div class="blog-tax-main">
              <strong>{{ item.name }}</strong>
              <span class="blog-tax-meta">/{{ item.slug }} · {{ item.postCount }} post{{ item.postCount === 1 ? '' : 's' }}</span>
              <span v-if="item.description" class="blog-tax-desc">{{ item.description }}</span>
            </div>
            <div class="blog-list-actions">
              <button type="button" class="blog-btn blog-btn--sm" @click="startTaxEdit(item)">Edit</button>
              <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="deleteTaxonomy(item)">Delete</button>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </main>
</template>

<style scoped>
.blog-taxonomy { color: var(--nara-fg); }
.blog-taxonomy .nara-title { font-size: 30px; font-weight: 650; letter-spacing: -0.025em; line-height: 1.15; }
.blog-tax-headtoggle {
  display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 12px;
  padding: 0; border: 0; background: transparent; color: var(--nara-fg);
  font: inherit; text-align: left; cursor: pointer;
}
.blog-tax-headtitle { font-size: 16px; font-weight: 600; letter-spacing: -0.01em; }
.blog-tax-chevron { width: 18px; height: 18px; color: var(--nara-muted); transition: transform 0.15s ease; }
.blog-tax-chevron.is-open { transform: rotate(180deg); }
.blog-form-row3 { display: grid; grid-template-columns: 1fr 1fr 1.3fr; gap: 14px; }
@media (max-width: 760px) { .blog-form-row3 { grid-template-columns: 1fr; } }
.blog-admin-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.blog-admin-sub { margin: 6px 0 0; color: var(--nara-muted); }
.blog-panel {
  margin-top: 20px; padding: 20px;
  border: 1px solid var(--nara-line); border-radius: 18px; background: var(--nara-surface);
}
.blog-panel h2 { margin: 0 0 16px; font-size: 16px; font-weight: 600; letter-spacing: -0.01em; }
.blog-form { display: flex; flex-direction: column; gap: 14px; margin-top: 16px; }
.blog-form label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 550; }
.blog-form label span { color: var(--nara-muted); }
.blog-form input {
  padding: 10px 12px; border: 1px solid var(--nara-line); border-radius: 12px;
  background: var(--nara-surface-soft); color: var(--nara-fg); font: inherit; font-size: 14px;
}
.blog-form input:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 1px; }
.blog-form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
@media (max-width: 640px) { .blog-form-row { grid-template-columns: 1fr; } }
.blog-form-actions { display: flex; gap: 8px; }
.blog-btn {
  display: inline-flex; align-items: center; justify-content: center;
  padding: 8px 14px; border: 1px solid var(--nara-line-strong); border-radius: 999px;
  background: var(--nara-surface); color: var(--nara-fg);
  font: inherit; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer;
}
.blog-btn:hover { background: var(--nara-surface-soft); }
.blog-btn:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
.blog-btn--primary { border-color: var(--nara-fg); background: var(--nara-fg); color: var(--nara-bg); }
.blog-btn--primary:hover { opacity: 0.88; }
.blog-btn--sm { padding: 5px 10px; font-size: 12px; }
.blog-btn--danger:hover { border-color: var(--nara-danger); color: var(--nara-danger); }
.blog-error { margin: 0 0 14px; color: var(--nara-danger); }
.blog-muted { color: var(--nara-muted); }
.blog-tax-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.blog-tax-list li {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 12px 0; border-top: 1px solid var(--nara-line); font-size: 13.5px;
}
.blog-tax-list li:first-child { border-top: 0; padding-top: 0; }
.blog-tax-main { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 1px; }
.blog-tax-main strong { font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.blog-tax-meta { color: var(--nara-faint); font-size: 12.5px; }
.blog-tax-desc { color: var(--nara-muted); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.blog-list-actions { display: flex; flex: none; gap: 6px; }
</style>
