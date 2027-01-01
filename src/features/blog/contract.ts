import { z } from 'zod';
import { API_REFUSAL_CODES } from '../../shared/security/codes';
import type { PermissionDeclaration } from '../../shared/security/permissions';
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
    action: 'edit',
    name: 'Edit Blog Posts',
    description: 'Edit, publish, and archive blog posts',
  },
  {
    action: 'delete',
    name: 'Delete Blog Posts',
    description: 'Delete blog posts permanently',
  },
] as const satisfies readonly PermissionDeclaration[];

/** The rule each Blog capability requires: its route enforces it, the application's navigation reads it. */
export interface BlogAccess {
  readonly view: AccessRule;
  readonly create: AccessRule;
  readonly edit: AccessRule;
  readonly delete: AccessRule;
}

/** Blog's policy for the permissions its binding declared under `resource`. */
export function blogAccess(resource: string): BlogAccess {
  const rules = permissionRules(resource, BLOG_PERMISSIONS);
  return { view: rules('view'), create: rules('create'), edit: rules('edit'), delete: rules('delete') };
}

export const BLOG_STATUSES = ['draft', 'published', 'archived'] as const;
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
]);
export type BlogBlock = z.infer<typeof blogBlockSchema>;

const postFields = {
  title: z.string().trim().min(1, 'Title is required').max(200),
  slug: blogSlugSchema,
  /** Optional: the server derives one from the first block when left blank. */
  excerpt: z.string().trim().max(500).default(''),
  body: z.array(blogBlockSchema).min(1, 'Body needs at least one block').max(200),
  status: blogStatusSchema.default('draft'),
  seoTitle: z.string().trim().max(200).optional(),
  seoDescription: z.string().trim().max(320).optional(),
  coverMediaId: z.string().trim().min(1).max(100).nullable().optional(),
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

export const blogPostCreateSchema = z.strictObject(postFields);
export type BlogPostCreateInput = z.infer<typeof blogPostCreateSchema>;

export const blogPostUpdateSchema = z.strictObject({
  ...postFields,
  /** The revision this edit was based on; a newer one refuses it with `STALE_REVISION`. */
  revision: z.number().int().positive(),
});
export type BlogPostUpdateInput = z.infer<typeof blogPostUpdateSchema>;

export const blogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: blogStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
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
export type BlogCategoryListResponse = BlogCategoryListSuccess | BlogError;
export type BlogTagListResponse = BlogTagListSuccess | BlogError;
export type StaleBlogCategoryError = z.infer<BlogResponseSchemas['categoryStale']>;
export type StaleBlogTagError = z.infer<BlogResponseSchemas['tagStale']>;
export type BlogCategoryResponse = BlogCategorySuccess | StaleBlogCategoryError | BlogError;
export type BlogTagResponse = BlogTagSuccess | StaleBlogTagError | BlogError;
