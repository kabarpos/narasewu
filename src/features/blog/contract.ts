import { z } from 'zod';
import { API_REFUSAL_CODES } from '../../shared/security/codes';
import type { PermissionDeclaration } from '../../shared/security/permissions';
import type { ActivityDeclaration } from '../../shared/security/activity';
import { permissionRules, type AccessRule } from '../../shared/security/access';

export const BLOG_MODULE_DISABLED = 'MODULE_DISABLED' as const;
export const BLOG_NOT_FOUND = 'NOT_FOUND' as const;
export const BLOG_SLUG_TAKEN = 'SLUG_TAKEN' as const;
export const BLOG_STALE_REVISION = 'STALE_REVISION' as const;

const BLOG_REFUSAL_CODES = [...API_REFUSAL_CODES, BLOG_MODULE_DISABLED, BLOG_NOT_FOUND, BLOG_SLUG_TAKEN] as const;

/** The actions Blog gates; the application's binding declares them to its access-control provider. */
export const BLOG_PERMISSIONS = [
  {
    action: 'view',
    name: 'View Blog',
    description: 'List drafts in the blog admin and preview unpublished posts',
  },
  {
    action: 'create',
    name: 'Create Blog Posts',
    description: 'Create new blog posts',
  },
  {
    action: 'edit-own',
    name: 'Edit Own Blog Posts',
    description: 'Edit, archive, and trash blog posts the account itself authored',
  },
  {
    action: 'edit-any',
    name: 'Edit Any Blog Posts',
    description: 'Edit, archive, and trash blog posts authored by anyone',
  },
  {
    action: 'publish',
    name: 'Publish Blog Posts',
    description: 'Publish posts and schedule them for publication',
  },
  {
    action: 'delete',
    name: 'Delete Blog Posts',
    description: 'Delete blog posts permanently',
  },
] as const satisfies readonly PermissionDeclaration[];

/** The actions Blog reports to the activity feed; the application binding declares them. */
export const BLOG_ACTIVITY = [
  { action: 'created', label: 'Blog post created', kind: 'create' },
  { action: 'updated', label: 'Blog post updated', kind: 'update' },
  { action: 'published', label: 'Blog post published', kind: 'update' },
  { action: 'scheduled', label: 'Blog post scheduled', kind: 'update' },
  { action: 'trashed', label: 'Blog post moved to trash', kind: 'delete' },
  { action: 'restored', label: 'Blog post restored', kind: 'update' },
  { action: 'purged', label: 'Blog post deleted permanently', kind: 'delete' },
] as const satisfies readonly ActivityDeclaration[];

/** The rule each Blog capability requires: its route enforces it, the application's navigation reads it. */
export interface BlogAccess {
  readonly view: AccessRule;
  readonly create: AccessRule;
  readonly editOwn: AccessRule;
  readonly editAny: AccessRule;
  readonly publish: AccessRule;
  readonly delete: AccessRule;
}

/** Blog's policy for the permissions its binding declared under `resource`. */
export function blogAccess(resource: string): BlogAccess {
  const rules = permissionRules(resource, BLOG_PERMISSIONS);
  return {
    view: rules('view'),
    create: rules('create'),
    editOwn: rules('edit-own'),
    editAny: rules('edit-any'),
    publish: rules('publish'),
    delete: rules('delete'),
  };
}

export const BLOG_STATUSES = ['draft', 'scheduled', 'published', 'archived', 'trashed'] as const;
export const blogStatusSchema = z.enum(BLOG_STATUSES);
export type BlogStatus = z.infer<typeof blogStatusSchema>;

export const blogSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Slug must be at least 3 characters')
  .max(80, 'Slug must be at most 80 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase words separated by hyphens');

/**
 * Post body as structured blocks, never raw HTML: templates render each block
 * through Vue interpolation, so post text cannot inject markup.
 */
export const blogBlockSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('paragraph'),
    text: z.string().trim().min(1).max(2000),
  }),
  z.strictObject({
    type: z.literal('heading'),
    text: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    type: z.literal('list'),
    items: z.array(z.string().trim().min(1).max(500)).min(1).max(50),
  }),
  z.strictObject({
    type: z.literal('faq'),
    question: z.string().trim().min(1).max(200),
    answer: z.string().trim().min(1).max(2000),
  }),
  z.strictObject({
    type: z.literal('image'),
    mediaId: z.string().trim().min(1).max(100),
    alt: z.string().trim().max(500),
    caption: z.string().trim().max(500).optional(),
  }),
  z.strictObject({
    type: z.literal('quote'),
    text: z.string().trim().min(1).max(2000),
    cite: z.string().trim().max(200).optional(),
  }),
  z.strictObject({
    type: z.literal('code'),
    code: z.string().min(1).max(10000),
    language: z.string().trim().max(30).optional(),
  }),
  z
    .strictObject({
      type: z.literal('table'),
      headers: z.array(z.string().trim().min(1).max(200)).min(1).max(8),
      rows: z.array(z.array(z.string().trim().max(500))).max(50),
    })
    .refine((table) => table.rows.every((row) => row.length === table.headers.length), {
      message: 'Every table row must have one cell per header',
    }),
  z.strictObject({
    type: z.literal('link'),
    url: z.string().trim().url().max(500),
    title: z.string().trim().max(200).optional(),
  }),
  z.strictObject({
    type: z.literal('embed'),
    url: z.string().trim().url().max(500).refine(isEmbedProviderUrl, {
      message: 'Only YouTube and Vimeo embeds are supported',
    }),
    title: z.string().trim().max(200).optional(),
  }),
]);

function isEmbedProviderUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname.replace(/^www\./, '');
    return host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be' || host === 'vimeo.com' || host === 'player.vimeo.com';
  } catch {
    return false;
  }
}

export type BlogBlock = z.infer<typeof blogBlockSchema>;

const postFields = {
  title: z.string().trim().min(1, 'Title is required').max(200),
  slug: blogSlugSchema,
  /** Optional: the server derives one from the first block when left blank. */
  excerpt: z.string().trim().max(500).default(''),
  /** When false, the excerpt never appears on public pages, cards, feeds, or public API responses. */
  showExcerpt: z.boolean().default(true),
  body: z.array(blogBlockSchema).min(1, 'Body needs at least one block').max(200),
  status: blogStatusSchema.default('draft'),
  seoTitle: z.string().trim().max(200).optional(),
  seoDescription: z.string().trim().max(320).optional(),
  coverMediaId: z.string().trim().min(1).max(100).nullable().optional(),
  /** Epoch seconds; required in the future when status is `scheduled`, stored as publishedAt. */
  scheduledAt: z.number().int().nonnegative().nullable().optional(),
  sticky: z.boolean().default(false),
  categoryIds: z.array(z.string().min(1)).max(20).default([]),
  tagIds: z.array(z.string().min(1)).max(20).default([]),
};

export const taxonomySlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Slug is required')
  .max(80, 'Slug must be at most 80 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase words separated by hyphens');

const taxonomyFields = {
  name: z.string().trim().min(1, 'Name is required').max(80),
  slug: taxonomySlugSchema.optional(),
  description: z.string().trim().max(500).default(''),
};

export const blogCategoryCreateSchema = z.strictObject(taxonomyFields);
export type BlogCategoryCreateInput = z.infer<typeof blogCategoryCreateSchema>;

export const blogCategoryUpdateSchema = z.strictObject({
  ...taxonomyFields,
  revision: z.number().int().positive(),
});
export type BlogCategoryUpdateInput = z.infer<typeof blogCategoryUpdateSchema>;

export const blogTagCreateSchema = z.strictObject(taxonomyFields);
export type BlogTagCreateInput = z.infer<typeof blogTagCreateSchema>;

export const blogTagUpdateSchema = z.strictObject({
  ...taxonomyFields,
  revision: z.number().int().positive(),
});
export type BlogTagUpdateInput = z.infer<typeof blogTagUpdateSchema>;

function scheduledAtIsFuture(value: { status: BlogStatus; scheduledAt?: number | null }): boolean {
  if (value.status !== 'scheduled') return true;
  return typeof value.scheduledAt === 'number' && value.scheduledAt > Math.floor(Date.now() / 1000);
}

export const blogPostCreateSchema = z.strictObject(postFields).refine(scheduledAtIsFuture, {
  message: 'Scheduled posts need a future date',
  path: ['scheduledAt'],
});
export type BlogPostCreateInput = z.infer<typeof blogPostCreateSchema>;

export const blogPostUpdateSchema = z
  .strictObject({
    ...postFields,
    /** The revision this edit was based on; a newer one refuses it with `STALE_REVISION`. */
    revision: z.number().int().positive(),
  })
  .refine(scheduledAtIsFuture, { message: 'Scheduled posts need a future date', path: ['scheduledAt'] });
export type BlogPostUpdateInput = z.infer<typeof blogPostUpdateSchema>;

/** Autosave loosens the publish rules: half-typed drafts save as-is, without bumping the revision. */
export const BLOG_COMMENT_STATUSES = ['pending', 'approved', 'spam'] as const;
export const blogCommentStatusSchema = z.enum(BLOG_COMMENT_STATUSES);
export type BlogCommentStatus = z.infer<typeof blogCommentStatusSchema>;

export const blogCommentCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(254).optional(),
  body: z.string().trim().min(1).max(1000),
  parentId: z.string().trim().min(1).max(100).nullable().optional(),
  /** Honeypot: humans never see or fill this field; bots that do get a fake success. */
  website: z.string().max(200).optional(),
});
export type BlogCommentCreateInput = z.infer<typeof blogCommentCreateSchema>;

export const blogCommentModerateSchema = z.strictObject({
  status: blogCommentStatusSchema,
});
export type BlogCommentModerateInput = z.infer<typeof blogCommentModerateSchema>;

export const blogCommentQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: blogCommentStatusSchema.optional(),
});
export type BlogCommentQuery = z.infer<typeof blogCommentQuerySchema>;

const blogPublicReplySchema = z.object({
  id: z.string(),
  authorName: z.string(),
  body: z.string(),
  createdAt: z.number().int().nonnegative(),
});

export const blogPublicCommentSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  authorName: z.string(),
  body: z.string(),
  createdAt: z.number().int().nonnegative(),
  replies: z.array(blogPublicReplySchema),
});
export type BlogPublicComment = z.infer<typeof blogPublicCommentSchema>;

export const blogAdminCommentSchema = z.object({
  id: z.string(),
  postId: z.string(),
  postTitle: z.string(),
  postSlug: z.string(),
  parentId: z.string().nullable(),
  authorName: z.string(),
  authorEmail: z.string(),
  authorId: z.string().nullable(),
  body: z.string(),
  status: blogCommentStatusSchema,
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type BlogAdminComment = z.infer<typeof blogAdminCommentSchema>;

export const blogBulkSchema = z.strictObject({
  ids: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
  action: z.enum(['publish', 'archive', 'trash']),
});
export type BlogBulkInput = z.infer<typeof blogBulkSchema>;

export const blogAutosaveSchema = z.strictObject({
  title: z.string().trim().max(200),
  slug: z.string().trim().max(80),
  excerpt: z.string().trim().max(500),
  showExcerpt: z.boolean().default(true),
  body: z.array(blogBlockSchema).max(200),
  status: blogStatusSchema,
  seoTitle: z.string().trim().max(200).optional(),
  seoDescription: z.string().trim().max(320).optional(),
  coverMediaId: z.string().trim().min(1).max(100).nullable().optional(),
  scheduledAt: z.number().int().nonnegative().nullable().optional(),
  sticky: z.boolean(),
  categoryIds: z.array(z.string().min(1)).max(20),
  tagIds: z.array(z.string().min(1)).max(20),
});
export type BlogAutosaveInput = z.infer<typeof blogAutosaveSchema>;

export const blogRevisionRestoreSchema = z.strictObject({
  /** The post revision this restore was based on; a newer one refuses it with `STALE_REVISION`. */
  revision: z.number().int().positive(),
});
export type BlogRevisionRestoreInput = z.infer<typeof blogRevisionRestoreSchema>;

export const blogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: blogStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
  authorId: z.string().trim().min(1).max(100).optional(),
  categorySlug: z.string().trim().min(1).max(80).optional(),
});
export type BlogQuery = z.infer<typeof blogQuerySchema>;

const taxonomyRefSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
});

const blogTaxonomySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string(),
  postCount: z.number().int().nonnegative(),
  publishedCount: z.number().int().nonnegative(),
  revision: z.number().int().positive(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

const blogPostSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  excerpt: z.string(),
  showExcerpt: z.boolean(),
  body: z.array(blogBlockSchema),
  status: blogStatusSchema,
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  authorId: z.string(),
  authorName: z.string().nullable(),
  coverMediaId: z.string().nullable(),
  coverUrl: z.string().nullable(),
  coverAlt: z.string().nullable(),
  sticky: z.boolean(),
  categories: z.array(taxonomyRefSchema),
  tags: z.array(taxonomyRefSchema),
  revision: z.number().int().positive(),
  publishedAt: z.number().int().nonnegative().nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

const blogRevisionSchema = z.object({
  id: z.string(),
  revision: z.number().int().positive(),
  title: z.string(),
  slug: z.string(),
  status: blogStatusSchema,
  excerpt: z.string(),
  authorId: z.string(),
  createdAt: z.number().int().nonnegative(),
});

const blogRevisionDetailSchema = z.object({
  id: z.string(),
  revision: z.number().int().positive(),
  title: z.string(),
  slug: z.string(),
  excerpt: z.string(),
  showExcerpt: z.boolean(),
  body: z.array(blogBlockSchema),
  status: blogStatusSchema,
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  coverMediaId: z.string().nullable(),
  scheduledAt: z.number().int().nonnegative().nullable(),
  sticky: z.boolean(),
  categoryIds: z.array(z.string()),
  tagIds: z.array(z.string()),
  authorId: z.string(),
  createdAt: z.number().int().nonnegative(),
});

const blogAutosaveRecordSchema = z.object({
  title: z.string(),
  slug: z.string(),
  excerpt: z.string(),
  showExcerpt: z.boolean().default(true),
  body: z.array(blogBlockSchema),
  status: blogStatusSchema,
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  coverMediaId: z.string().nullable(),
  scheduledAt: z.number().int().nonnegative().nullable(),
  sticky: z.boolean(),
  categoryIds: z.array(z.string()),
  tagIds: z.array(z.string()),
  savedAt: z.number().int().nonnegative(),
  authorId: z.string(),
});

const errorSchema = z.object({
  success: z.literal(false),
  message: z.string(),
  // STALE_REVISION stays out of the generic error: it has its own shape with `current`.
  code: z.enum(BLOG_REFUSAL_CODES),
});

export function blogResponseSchemas() {
  return {
    listSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({
        posts: z.array(blogPostSchema),
        total: z.number().int().nonnegative(),
        page: z.number().int().positive(),
        limit: z.number().int().positive(),
      }),
    }),
    postSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ post: blogPostSchema }),
    }),
    categoryListSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ categories: z.array(blogTaxonomySchema) }),
    }),
    tagListSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ tags: z.array(blogTaxonomySchema) }),
    }),
    categorySuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ category: blogTaxonomySchema }),
    }),
    tagSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ tag: blogTaxonomySchema }),
    }),
    deletedSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ id: z.string() }),
    }),
    revisionsSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ revisions: z.array(blogRevisionSchema) }),
    }),
    revisionSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ revision: blogRevisionDetailSchema }),
    }),
    autosaveSuccess: z.object({
      success: z.literal(true),
      message: z.string(),
      data: z.object({ autosave: blogAutosaveRecordSchema.nullable() }),
    }),
    stale: z.object({
      success: z.literal(false),
      message: z.string(),
      code: z.literal(BLOG_STALE_REVISION),
      current: blogPostSchema,
    }),
    categoryStale: z.object({
      success: z.literal(false),
      message: z.string(),
      code: z.literal(BLOG_STALE_REVISION),
      current: blogTaxonomySchema,
    }),
    tagStale: z.object({
      success: z.literal(false),
      message: z.string(),
      code: z.literal(BLOG_STALE_REVISION),
      current: blogTaxonomySchema,
    }),
    error: errorSchema,
  };
}

type BlogResponseSchemas = ReturnType<typeof blogResponseSchemas>;
export type BlogPost = z.infer<BlogResponseSchemas['postSuccess']>['data']['post'];
export type BlogCategory = z.infer<BlogResponseSchemas['categorySuccess']>['data']['category'];
export type BlogTag = z.infer<BlogResponseSchemas['tagSuccess']>['data']['tag'];
export type BlogCategoryListSuccess = z.infer<BlogResponseSchemas['categoryListSuccess']>;
export type BlogTagListSuccess = z.infer<BlogResponseSchemas['tagListSuccess']>;
export type BlogCategorySuccess = z.infer<BlogResponseSchemas['categorySuccess']>;
export type BlogTagSuccess = z.infer<BlogResponseSchemas['tagSuccess']>;
export type BlogListSuccess = z.infer<BlogResponseSchemas['listSuccess']>;
export type BlogPostSuccess = z.infer<BlogResponseSchemas['postSuccess']>;
export type BlogDeletedSuccess = z.infer<BlogResponseSchemas['deletedSuccess']>;
export type StaleBlogPostError = z.infer<BlogResponseSchemas['stale']>;
export type BlogError = z.infer<BlogResponseSchemas['error']>;
export type BlogListResponse = BlogListSuccess | BlogError;
export type BlogPostResponse = BlogPostSuccess | StaleBlogPostError | BlogError;
export type BlogDeleteResponse = BlogDeletedSuccess | BlogError;
export type BlogRevision = z.infer<BlogResponseSchemas['revisionsSuccess']>['data']['revisions'][number];
export type BlogRevisionDetail = z.infer<BlogResponseSchemas['revisionSuccess']>['data']['revision'];
export type BlogAutosaveRecord = z.infer<BlogResponseSchemas['autosaveSuccess']>['data']['autosave'];
export type BlogRevisionsResponse =
  | z.infer<BlogResponseSchemas['revisionsSuccess']>
  | z.infer<BlogResponseSchemas['revisionSuccess']>
  | BlogError;
export type BlogAutosaveResponse = z.infer<BlogResponseSchemas['autosaveSuccess']> | BlogError;
export type BlogCategoryListResponse = BlogCategoryListSuccess | BlogError;
export type BlogTagListResponse = BlogTagListSuccess | BlogError;
export type StaleBlogCategoryError = z.infer<BlogResponseSchemas['categoryStale']>;
export type StaleBlogTagError = z.infer<BlogResponseSchemas['tagStale']>;
export type BlogCategoryResponse = BlogCategorySuccess | StaleBlogCategoryError | BlogError;
export type BlogTagResponse = BlogTagSuccess | StaleBlogTagError | BlogError;
