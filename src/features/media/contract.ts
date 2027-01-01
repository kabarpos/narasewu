import { z } from 'zod';
import { API_REFUSAL_CODES } from '../../shared/security/codes';
import type { PermissionDeclaration } from '../../shared/security/permissions';
import type { ActivityDeclaration } from '../../shared/security/activity';
import { permissionRules, type AccessRule } from '../../shared/security/access';

export const featureName = 'media' as const;

export const MEDIA_NOT_FOUND = 'NOT_FOUND' as const;
export const MEDIA_STALE_REVISION = 'STALE_REVISION' as const;
export const MEDIA_INVALID_FILE_TYPE = 'INVALID_FILE_TYPE' as const;
export const MEDIA_FILE_TOO_LARGE = 'FILE_TOO_LARGE' as const;
export const MEDIA_IN_USE = 'MEDIA_IN_USE' as const;
export const MEDIA_QUOTA_EXCEEDED = 'QUOTA_EXCEEDED' as const;

const MEDIA_REFUSAL_CODES = [
  ...API_REFUSAL_CODES,
  MEDIA_NOT_FOUND,
  MEDIA_INVALID_FILE_TYPE,
  MEDIA_FILE_TOO_LARGE,
  MEDIA_IN_USE,
  MEDIA_QUOTA_EXCEEDED,
] as const;

/** The actions Media reports to the activity feed; the application binding declares them. */
export const MEDIA_ACTIVITY = [
  { action: 'uploaded', label: 'Media uploaded', kind: 'create' },
  { action: 'replaced', label: 'Media replaced', kind: 'update' },
  { action: 'deleted', label: 'Media moved to trash', kind: 'delete' },
  { action: 'restored', label: 'Media restored from trash', kind: 'update' },
  { action: 'purged', label: 'Media deleted permanently', kind: 'delete' },
] as const satisfies readonly ActivityDeclaration[];

/** The actions Media gates; the application's binding declares them to its access-control provider. */
export const MEDIA_PERMISSIONS = [
  {
    action: 'view',
    name: 'View Own Media',
    description: 'List and open media the account itself uploaded',
  },
  {
    action: 'upload',
    name: 'Upload Media',
    description: 'Upload and manage media the account itself uploaded',
  },
  {
    action: 'manage-all',
    name: 'Manage All Media',
    description: 'View and manage media uploaded by every user',
  },
] as const satisfies readonly PermissionDeclaration[];

/** The rule the manage-all capability requires; per-user ownership is enforced in the repository queries. */
export interface MediaAccess {
  readonly view: AccessRule;
  readonly upload: AccessRule;
  readonly manageAll: AccessRule;
}

/** Media's policy for the permissions its binding declared under `resource`. */
export function mediaAccess(resource: string): MediaAccess {
  const rules = permissionRules(resource, MEDIA_PERMISSIONS);
  return { view: rules('view'), upload: rules('upload'), manageAll: rules('manage-all') };
}

export const MEDIA_KINDS = ['image', 'video', 'audio'] as const;
export const mediaKindSchema = z.enum(MEDIA_KINDS);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const MEDIA_VARIANTS = ['original', 'thumb', 'medium', 'large'] as const;
export const mediaVariantSchema = z.enum(MEDIA_VARIANTS);
export type MediaVariant = z.infer<typeof mediaVariantSchema>;

export const MEDIA_SORTS = ['newest', 'oldest', 'title', 'size'] as const;
export const mediaSortSchema = z.enum(MEDIA_SORTS);
export type MediaSort = z.infer<typeof mediaSortSchema>;

export const mediaQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  q: z.string().trim().max(120).optional(),
  kind: mediaKindSchema.optional(),
  unused: z.enum(['true', 'false']).optional(),
  scope: z.enum(['mine', 'all']).default('mine'),
  sort: mediaSortSchema.default('newest'),
});
export type MediaQuery = z.infer<typeof mediaQuerySchema>;

export const mediaUpdateSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  altText: z.string().trim().max(500).optional(),
  caption: z.string().trim().max(500).optional(),
  description: z.string().trim().max(2000).optional(),
  focalX: z.number().min(0).max(1).nullable().optional(),
  focalY: z.number().min(0).max(1).nullable().optional(),
  /** The revision this edit was based on; a newer one refuses it with `STALE_REVISION`. */
  revision: z.number().int().positive(),
});
export type MediaUpdateInput = z.infer<typeof mediaUpdateSchema>;

const mediaVariantInfoSchema = z.object({
  url: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().nonnegative(),
});

const mediaItemSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  kind: mediaKindSchema,
  title: z.string(),
  altText: z.string(),
  caption: z.string(),
  description: z.string(),
  sourceMimeType: z.string(),
  mimeType: z.string(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  sizeBytes: z.number().int().nonnegative(),
  focalX: z.number().min(0).max(1).nullable(),
  focalY: z.number().min(0).max(1).nullable(),
  revision: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  url: z.string(),
  sizes: z.object({
    thumb: mediaVariantInfoSchema.optional(),
    medium: mediaVariantInfoSchema.optional(),
    large: mediaVariantInfoSchema.optional(),
  }),
});

const errorSchema = z.object({
  success: z.literal(false),
  message: z.string(),
  // STALE_REVISION stays out of the generic error: it has its own shape with `current`.
  code: z.enum(MEDIA_REFUSAL_CODES),
});

const mediaUsageSchema = z.object({
  postId: z.string(),
  slug: z.string(),
  title: z.string(),
  status: z.enum(['draft', 'scheduled', 'published', 'archived', 'trashed']),
});

export function mediaResponseSchemas() {
  return {
    listSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({
        items: z.array(mediaItemSchema),
        total: z.number().int().nonnegative(),
        page: z.number().int().positive(),
        limit: z.number().int().positive(),
        usageBytes: z.number().int().nonnegative(),
        quotaBytes: z.number().int().positive(),
      }),
    }),
    itemSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ media: mediaItemSchema }),
    }),
    usagesSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ usages: z.array(mediaUsageSchema) }),
    }),
    deletedSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ id: z.string() }),
    }),
    stale: z.object({
      success: z.literal(false),
      message: z.string(),
      code: z.literal(MEDIA_STALE_REVISION),
      current: mediaItemSchema,
    }),
    error: errorSchema,
  };
}

type MediaResponseSchemas = ReturnType<typeof mediaResponseSchemas>;
export type MediaItem = z.infer<MediaResponseSchemas['itemSuccess']>['data']['media'];
export type MediaListSuccess = z.infer<MediaResponseSchemas['listSuccess']>;
export type MediaItemSuccess = z.infer<MediaResponseSchemas['itemSuccess']>;
export type MediaUsage = z.infer<MediaResponseSchemas['usagesSuccess']>['data']['usages'][number];
export type MediaUsagesSuccess = z.infer<MediaResponseSchemas['usagesSuccess']>;
export type MediaDeletedSuccess = z.infer<MediaResponseSchemas['deletedSuccess']>;
export type StaleMediaError = z.infer<MediaResponseSchemas['stale']>;
export type MediaError = z.infer<MediaResponseSchemas['error']>;
export type MediaListResponse = MediaListSuccess | MediaError;
export type MediaUsagesResponse = MediaUsagesSuccess | MediaError;
export type MediaItemResponse = MediaItemSuccess | StaleMediaError | MediaError;
export type MediaDeleteResponse = MediaDeletedSuccess | MediaError;
export type MediaRestoreResponse = MediaDeletedSuccess | MediaError;
export type FeatureName = typeof featureName;
