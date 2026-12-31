<script setup lang="ts" generic="T extends string | number">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

interface NaraSelectOption<T> {
  value: T;
  label: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: T;
    options: readonly NaraSelectOption<T>[];
    id?: string;
    ariaLabel?: string;
    disabled?: boolean;
    size?: 'default' | 'compact';
    placeholder?: string;
  }>(),
  {
    id: undefined,
    ariaLabel: undefined,
    disabled: false,
    size: 'default',
    placeholder: undefined,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: T];
  change: [value: T];
}>();

const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const optionElements = ref<(HTMLElement | null)[]>([]);
const isOpen = ref(false);
const highlightedIndex = ref(-1);
const listboxId = `${useId().replace(/[^a-zA-Z0-9_-]/g, '')}-listbox`;

const selectedIndex = computed(() => props.options.findIndex((option) => option.value === props.modelValue));
const selectedLabel = computed(
  () => props.options[selectedIndex.value]?.label ?? props.placeholder ?? String(props.modelValue ?? ''),
);

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) closeMenu();
  },
);

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
});

function onDocumentPointerDown(event: PointerEvent): void {
  if (isOpen.value && root.value && !root.value.contains(event.target as Node)) closeMenu();
}

function setOptionRef(element: unknown, index: number): void {
  optionElements.value[index] = element instanceof HTMLElement ? element : null;
}

function focusOption(index: number): void {
  highlightedIndex.value = index;
  optionElements.value[index]?.focus({ preventScroll: true });
}

function openMenu(): void {
  if (props.disabled || isOpen.value || props.options.length === 0) return;
  isOpen.value = true;
  const index = selectedIndex.value >= 0 ? selectedIndex.value : 0;
  void nextTick(() => focusOption(index));
}

function closeMenu(returnFocus = false): void {
  isOpen.value = false;
  highlightedIndex.value = -1;
  if (returnFocus) trigger.value?.focus();
}

function toggleMenu(): void {
  if (isOpen.value) closeMenu();
  else openMenu();
}

function selectOption(index: number): void {
  const option = props.options[index];
  if (!option) return;
  if (option.value !== props.modelValue) {
    emit('update:modelValue', option.value);
    emit('change', option.value);
  }
  closeMenu(true);
}

function onTriggerKeydown(event: KeyboardEvent): void {
  if (props.disabled) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    openMenu();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    openMenu();
  }
}

function onMenuKeydown(event: KeyboardEvent, index: number): void {
  const lastIndex = props.options.length - 1;
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      focusOption((index + 1) % props.options.length);
      break;
    case 'ArrowUp':
      event.preventDefault();
      focusOption((index - 1 + props.options.length) % props.options.length);
      break;
    case 'Home':
      event.preventDefault();
      focusOption(0);
      break;
    case 'End':
      event.preventDefault();
      focusOption(lastIndex);
      break;
    case 'Enter':
    case ' ':
      event.preventDefault();
      selectOption(index);
      break;
    case 'Escape':
      event.preventDefault();
      closeMenu(true);
      break;
    case 'Tab':
      closeMenu();
      break;
    default:
      if (event.key.length === 1) {
        const typed = event.key.toLowerCase();
        const next = props.options.findIndex(
          (option, candidate) => candidate > index && option.label.toLowerCase().startsWith(typed),
        );
        const wrapped = next >= 0 ? next : props.options.findIndex((option) => option.label.toLowerCase().startsWith(typed));
        if (wrapped >= 0) {
          event.preventDefault();
          focusOption(wrapped);
        }
      }
  }
}
</script>

<template>
  <div
    ref="root"
    class="nara-select"
    :class="{ 'nara-select--compact': size === 'compact', 'is-open': isOpen, 'is-disabled': disabled }"
  >
    <button
      :id="id"
      ref="trigger"
      type="button"
      class="nara-select-trigger"
      :disabled="disabled"
      aria-haspopup="listbox"
      :aria-expanded="isOpen"
      :aria-controls="listboxId"
      :aria-label="ariaLabel"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      <span class="nara-select-value">{{ selectedLabel }}</span>
      <svg class="nara-select-chevron" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>
    <ul
      v-if="isOpen"
      :id="listboxId"
      role="listbox"
      :aria-label="ariaLabel"
      class="nara-select-menu"
    >
      <li
        v-for="(option, index) in options"
        :key="String(option.value)"
        :ref="(element) => setOptionRef(element, index)"
        role="option"
        :data-value="option.value"
        :aria-selected="index === selectedIndex"
        tabindex="-1"
        class="nara-select-option"
        :class="{ 'is-selected': index === selectedIndex, 'is-highlighted': index === highlightedIndex }"
        @click="selectOption(index)"
        @mouseenter="highlightedIndex = index"
        @keydown="onMenuKeydown($event, index)"
      >
        <span class="nara-select-option-label">{{ option.label }}</span>
        <svg v-if="index === selectedIndex" class="nara-select-check" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="m5 13 4 4L19 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.nara-select {
  position: relative;
  min-width: 0;
}
.nara-select-trigger {
  display: flex;
  width: 100%;
  height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
}
.nara-select--compact .nara-select-trigger {
  height: 32px;
  padding: 0 10px;
  font-size: 12.5px;
}
.nara-select-trigger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--foreground) 40%, transparent);
}
.nara-select-trigger:focus-visible,
.nara-select.is-open .nara-select-trigger {
  border-color: var(--primary);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary) 12%, transparent);
}
.nara-select-trigger:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.nara-select-value {
  overflow: hidden;
  flex: 1 1 auto;
  min-width: 0;
  text-transform: capitalize;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nara-select-chevron {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--nara-muted);
  transition: transform 0.15s ease;
}
.nara-select.is-open .nara-select-chevron {
  transform: rotate(180deg);
}
.nara-select-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  left: 0;
  z-index: 50;
  min-width: 100%;
  max-height: 240px;
  margin: 0;
  padding: 6px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: var(--card);
  box-shadow: var(--nara-shadow-lift);
  list-style: none;
  animation: nara-select-in 0.12s ease both;
}
@keyframes nara-select-in {
  from { opacity: 0; transform: translateY(-2px); }
  to { opacity: 1; transform: translateY(0); }
}
.nara-select-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 12px;
  color: var(--foreground);
  font-size: 14px;
  cursor: pointer;
  outline: none;
}
.nara-select--compact .nara-select-option {
  padding: 7px 10px;
  font-size: 12.5px;
}
.nara-select-option.is-highlighted {
  background: color-mix(in srgb, var(--primary) 10%, transparent);
}
.nara-select-option.is-selected {
  font-weight: 650;
}
.nara-select-option-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-transform: capitalize;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nara-select-check {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--primary);
}
</style>
