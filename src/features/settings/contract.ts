import { z } from 'zod';
import { API_REFUSAL_CODES } from '../../shared/security/codes';
import { permissionRules, type AccessRule } from '../../shared/security/access';
import type { PermissionDeclaration } from '../../shared/security/permissions';
import { emailSchema } from '../../shared/security/input';

/** The actions Settings gates; the application's binding declares them to its access-control provider. */
export const SETTINGS_PERMISSIONS = [
  {
    action: 'view',
    name: 'View Settings',
    description: 'View all site settings, including internal ones',
  },
  {
    action: 'edit',
    name: 'Edit Settings',
    description: 'Change site settings',
  },
] as const satisfies readonly PermissionDeclaration[];

/** The rule each Settings capability requires: its routes enforce it, the application's navigation reads it. */
export interface SettingsAccess {
  readonly view: AccessRule;
  readonly edit: AccessRule;
}

/** Settings' policy for the permissions its binding declared under `resource`. */
export function settingsAccess(resource: string): SettingsAccess {
  const rules = permissionRules(resource, SETTINGS_PERMISSIONS);
  return { view: rules('view'), edit: rules('edit') };
}

/** Refusal code: the update was based on an older revision; the response carries every setting as it is now. */
export const SETTINGS_STALE_REVISION = 'STALE_REVISION' as const;

const SETTINGS_FILE_REFUSAL_CODES = ['FILE_REQUIRED', 'FILE_TOO_LARGE', 'INVALID_FILE_TYPE', 'UPLOAD_FAILED'] as const;

/** Refusal codes Settings' routes answer with, besides the ones every API route can. */
export const SETTINGS_REFUSAL_CODES = [...API_REFUSAL_CODES, SETTINGS_STALE_REVISION, ...SETTINGS_FILE_REFUSAL_CODES] as const;

export const SETTING_GROUPS = [
  { id: 'general', label: 'General & Branding' },
  { id: 'appearance', label: 'Appearance & Theme' },
  { id: 'contact', label: 'Contact & Support' },
  { id: 'seo', label: 'SEO Optimization' },
  { id: 'email', label: 'Email Service' },
  { id: 'security', label: 'Session Security' },
  { id: 'modules', label: 'Modules' },
] as const;

export type SettingGroupId = (typeof SETTING_GROUPS)[number]['id'];

export type SettingValueType = 'string' | 'textarea' | 'select' | 'color' | 'file' | 'boolean' | 'number';
export type SettingVisibility = 'public' | 'internal';
export type SettingValue = string | number | boolean;

export interface SettingDefinition {
  readonly key: string;
  readonly group: SettingGroupId;
  readonly label: string;
  readonly type: SettingValueType;
  /** `public` settings are readable without a session; `internal` ones need the view permission. */
  readonly visibility: SettingVisibility;
  /** Stored and served, but the settings page intentionally does not render a control for it. */
  readonly visibleInUi: boolean;
  readonly defaultValue: SettingValue;
  readonly options?: readonly string[];
}

/**
 * Every setting the site owns, in display order. Adding a setting is adding
 * one row here plus its value schema below; storage, defaults, the public
 * filter, and the settings page all read this registry.
 */
export const SETTING_DEFINITIONS = [
  { key: 'site.name', group: 'general', label: 'Site Name', type: 'string', visibility: 'public', visibleInUi: true, defaultValue: 'Bunely Platform' },
  { key: 'site.tagline', group: 'general', label: 'Site Tagline', type: 'string', visibility: 'public', visibleInUi: true, defaultValue: 'Next-Gen Universal Admin Starter Kit' },
  { key: 'site.logo_light', group: 'general', label: 'Site Logo (Light Mode)', type: 'file', visibility: 'public', visibleInUi: true, defaultValue: '/nara.png' },
  { key: 'site.logo_dark', group: 'general', label: 'Site Logo (Dark Mode)', type: 'file', visibility: 'public', visibleInUi: true, defaultValue: '/nara.png' },
  { key: 'site.favicon', group: 'general', label: 'Site Favicon', type: 'file', visibility: 'public', visibleInUi: true, defaultValue: '/nara.png' },
  { key: 'site.language', group: 'general', label: 'Default Language', type: 'select', visibility: 'public', visibleInUi: true, defaultValue: 'id', options: ['id', 'en'] },
  { key: 'appearance.theme', group: 'appearance', label: 'Default Theme Mode', type: 'select', visibility: 'public', visibleInUi: true, defaultValue: 'light', options: ['system', 'light', 'dark'] },
  { key: 'appearance.primary_color', group: 'appearance', label: 'Brand Primary Color', type: 'color', visibility: 'public', visibleInUi: true, defaultValue: '#000000' },
  { key: 'contact.email', group: 'contact', label: 'Service Email', type: 'string', visibility: 'public', visibleInUi: true, defaultValue: 'support@bunely.dev' },
  { key: 'contact.whatsapp', group: 'contact', label: 'WhatsApp Hotline', type: 'string', visibility: 'public', visibleInUi: true, defaultValue: '+628111111111' },
  { key: 'contact.address', group: 'contact', label: 'Office Address', type: 'textarea', visibility: 'public', visibleInUi: true, defaultValue: 'Jakarta, Indonesia' },
  { key: 'seo.title', group: 'seo', label: 'Meta Title', type: 'string', visibility: 'public', visibleInUi: true, defaultValue: 'Bunely — Universal Production Starter Kit' },
  { key: 'seo.description', group: 'seo', label: 'Meta Description', type: 'textarea', visibility: 'public', visibleInUi: true, defaultValue: 'Starter kit Admin Panel & User Portal — build production-ready applications faster.' },
  { key: 'seo.og_image', group: 'seo', label: 'Social Preview Image (OG)', type: 'file', visibility: 'public', visibleInUi: true, defaultValue: '' },
  { key: 'email.from_name', group: 'email', label: 'Sender Name', type: 'string', visibility: 'internal', visibleInUi: true, defaultValue: 'Bunely Notifications' },
  { key: 'email.from_address', group: 'email', label: 'Sender Address', type: 'string', visibility: 'internal', visibleInUi: true, defaultValue: 'noreply@bunely.dev' },
  { key: 'security.require_email_verification', group: 'security', label: 'Require Email Verification', type: 'boolean', visibility: 'internal', visibleInUi: true, defaultValue: false },
  { key: 'security.session_timeout', group: 'security', label: 'Session Duration (seconds)', type: 'number', visibility: 'internal', visibleInUi: true, defaultValue: 86400 },
  { key: 'modules.blog_enabled', group: 'modules', label: 'Blog module', type: 'boolean', visibility: 'public', visibleInUi: true, defaultValue: true },
] as const satisfies readonly SettingDefinition[];

export type SettingKey = (typeof SETTING_DEFINITIONS)[number]['key'];

export function settingDefinition(key: string): SettingDefinition | undefined {
  return SETTING_DEFINITIONS.find((definition) => definition.key === key);
}

export const BRANDING_VARIANTS = ['logo-light', 'logo-dark', 'favicon', 'og-image'] as const;
export type BrandingVariant = (typeof BRANDING_VARIANTS)[number];

export const BRANDING_MAX_FILE_SIZE_MB = 2;
export const BRANDING_MAX_FILE_SIZE_BYTES = BRANDING_MAX_FILE_SIZE_MB * 1024 * 1024;

/** Upload route variant → the setting it populates. File settings accept only uploads stored under their variant. */
const BRANDING_SETTING_BY_VARIANT: Record<BrandingVariant, SettingKey> = {
  'logo-light': 'site.logo_light',
  'logo-dark': 'site.logo_dark',
  favicon: 'site.favicon',
  'og-image': 'seo.og_image',
};

export function brandingSettingForVariant(variant: string): SettingKey | undefined {
  return (BRANDING_SETTING_BY_VARIANT as Record<string, SettingKey>)[variant];
}

export function brandingVariantForSetting(key: string): BrandingVariant | undefined {
  return Object.entries(BRANDING_SETTING_BY_VARIANT).find(([, settingKey]) => settingKey === key)?.[0] as BrandingVariant | undefined;
}

const shortText = z.string().trim().max(160);
const longText = z.string().trim().max(1000);
/** File settings store uploads only: the served branding path for their variant, or the seeded default. Links are refused. */
const brandingFile = (variant: BrandingVariant, fallback: string) =>
  z.union([
    z.literal(fallback),
    z.string().regex(new RegExp(`^/api/settings/branding/${variant}/[a-f0-9-]+\\.webp$`, 'i'), 'Upload a file instead of entering a link'),
  ]);
const ogImageFile = z.union([
  z.literal(''),
  z.string().regex(/^\/api\/settings\/branding\/og-image\/[a-f0-9-]+\.webp$/i, 'Upload a file instead of entering a link'),
]);
const choice = (options: readonly string[]) =>
  z.string().refine((value) => options.includes(value), 'Unsupported option');

/** The value shape each setting accepts, keyed by the registry above. */
export const SETTING_VALUE_SCHEMAS: Record<SettingKey, z.ZodType<unknown>> = {
  'site.name': z.string().trim().min(1).max(120),
  'site.tagline': shortText,
  'site.logo_light': brandingFile('logo-light', '/nara.png'),
  'site.logo_dark': brandingFile('logo-dark', '/nara.png'),
  'site.favicon': brandingFile('favicon', '/nara.png'),
  'site.language': choice(['id', 'en']),
  'appearance.theme': choice(['system', 'light', 'dark']),
  'appearance.primary_color': z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Must be a hex color like #000000'),
  'contact.email': emailSchema,
  'contact.whatsapp': z
    .string()
    .trim()
    .max(24)
    .regex(/^[+0-9][0-9\s-]*$/, 'Must be a phone number'),
  'contact.address': longText,
  'seo.title': z.string().trim().max(200),
  'seo.description': longText,
  'seo.og_image': ogImageFile,
  'email.from_name': shortText,
  'email.from_address': emailSchema,
  'security.require_email_verification': z.boolean(),
  'security.session_timeout': z.number().int().min(60).max(31_536_000),
  'modules.blog_enabled': z.boolean(),
};

export interface StoredSetting {
  readonly key: string;
  readonly value: SettingValue;
  readonly revision: number;
  readonly updatedAt: number;
}

const storedSettingSchema = z.object({
  key: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
  revision: z.number().int().positive(),
  updatedAt: z.number().int().nonnegative(),
});

const errorSchema = z.object({
  success: z.literal(false),
  message: z.string(),
  // STALE_REVISION stays out of the generic error: it has its own shape with `current`.
  code: z.enum([...API_REFUSAL_CODES, ...SETTINGS_FILE_REFUSAL_CODES]),
});

export function settingsResponseSchemas() {
  return {
    /** Public values only: branding, appearance, contact, and SEO. */
    publicSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])) }),
    }),
    /** Every setting with its revision, for the settings page. */
    adminSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ settings: z.array(storedSettingSchema) }),
    }),
    /** One uploaded branding file stored and applied to its setting. */
    uploadSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ url: z.string(), setting: storedSettingSchema }),
    }),
    stale: z.object({
      success: z.literal(false),
      message: z.string(),
      code: z.literal(SETTINGS_STALE_REVISION),
      current: z.array(storedSettingSchema),
    }),
    error: errorSchema,
  };
}

type SettingsResponseSchemas = ReturnType<typeof settingsResponseSchemas>;
export type PublicSettingsSuccess = z.infer<SettingsResponseSchemas['publicSuccess']>;
export type AdminSettingsSuccess = z.infer<SettingsResponseSchemas['adminSuccess']>;
export type StaleSettingsError = z.infer<SettingsResponseSchemas['stale']>;
export type SettingsError = z.infer<SettingsResponseSchemas['error']>;
export type SettingsResponse = PublicSettingsSuccess | AdminSettingsSuccess | SettingsError;
export type SettingsUpdateResponse = AdminSettingsSuccess | StaleSettingsError | SettingsError;
export type SettingsUploadSuccess = z.infer<SettingsResponseSchemas['uploadSuccess']>;
export type SettingsUploadResponse = SettingsUploadSuccess | SettingsError;

/** One edit entry: the value being set and the revision it was based on. */
export const settingsUpdateSchema = z.object({
  entries: z
    .array(
      z.strictObject({
        key: z.string().trim().min(1).max(64),
        revision: z.number().int().positive(),
        value: z.union([
          z.string().max(2000),
          z.number().int().nonnegative().max(31_536_000),
          z.boolean(),
        ]),
      }),
    )
    .min(1)
    .max(SETTING_DEFINITIONS.length),
});

export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;
export type SettingsUpdateEntry = SettingsUpdateInput['entries'][number];
