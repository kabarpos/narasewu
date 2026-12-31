import { randomUUID } from 'node:crypto';
import { getCookie } from 'hono/cookie';
import { Hono } from 'hono';
import type { Context } from 'hono';
import sharp from 'sharp';
import {
  BRANDING_MAX_FILE_SIZE_BYTES,
  BRANDING_MAX_FILE_SIZE_MB,
  BRANDING_VARIANTS,
  SETTINGS_STALE_REVISION,
  brandingSettingForVariant,
  settingsUpdateSchema,
  type AdminSettingsSuccess,
  type BrandingVariant,
  type PublicSettingsSuccess,
  type SettingsUploadSuccess,
  type StoredSetting,
} from '../contract';
import type { SettingsServerHost } from './host';
import { listPublicSettings, listSettings, parseSettingValue, setSettingValue, updateSettings } from './repository';
import { createGuard, jsonInput, publicRoute, type RoutePolicy } from '../../../shared/security';

const BRANDING_STORAGE_PREFIX = 'branding';

const BRANDING_UPLOAD_LIMITS: Record<BrandingVariant, { width: number; height: number }> = {
  'logo-light': { width: 1024, height: 1024 },
  'logo-dark': { width: 1024, height: 1024 },
  favicon: { width: 256, height: 256 },
  'og-image': { width: 1600, height: 1600 },
};

const IMAGE_MAGIC_BYTES: Record<string, number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/gif': [0x47, 0x49, 0x46, 0x38],
  'image/webp': [0x52, 0x49, 0x46, 0x46],
};

function hasMagicBytes(buffer: Buffer, mimeType: string): boolean {
  const expected = IMAGE_MAGIC_BYTES[mimeType];
  if (!expected || buffer.length < expected.length) return false;
  if (!expected.every((byte, index) => buffer[index] === byte)) return false;
  return mimeType !== 'image/webp' || buffer.subarray(8, 12).toString('ascii') === 'WEBP';
}

function uploadedFile(value: unknown): File | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('arrayBuffer' in value) ||
    typeof value.arrayBuffer !== 'function' ||
    !('size' in value) ||
    typeof value.size !== 'number' ||
    !('type' in value) ||
    typeof value.type !== 'string'
  ) {
    return undefined;
  }
  return value as File;
}

function invalidFile<C extends string>(context: Context, message: string, code: C, status = 400) {
  return context.json({ success: false as const, message, code }, status as 400 | 413);
}

function isBrandingVariant(value: string | undefined): value is BrandingVariant {
  return value !== undefined && (BRANDING_VARIANTS as readonly string[]).includes(value);
}

function validBrandingFilename(filename: string): boolean {
  return /^[a-f0-9-]+\.webp$/i.test(filename);
}

function brandingStorageKey(variant: BrandingVariant, filename: string): string {
  return `${BRANDING_STORAGE_PREFIX}/${variant}/${filename}`;
}

function previousBrandingStorageKey(variant: BrandingVariant, url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  const prefix = `/api/settings/branding/${variant}/`;
  if (!url.startsWith(prefix)) return undefined;
  const filename = url.slice(prefix.length);
  return validBrandingFilename(filename) ? brandingStorageKey(variant, filename) : undefined;
}

const uploadBrandingHandlerFor = (host: SettingsServerHost, variant: BrandingVariant) => async (context: Context) => {
  const key = brandingSettingForVariant(variant);
  if (!key) {
    return invalidFile(context, 'Unknown branding file', 'VALIDATION_ERROR');
  }

  let body: Record<string, string | File | (string | File)[]>;
  try {
    body = await context.req.parseBody();
  } catch {
    return invalidFile(context, 'Branding file is required', 'FILE_REQUIRED');
  }
  const file = uploadedFile(body.file);
  if (!file) return invalidFile(context, 'Branding file is required', 'FILE_REQUIRED');
  if (file.size > BRANDING_MAX_FILE_SIZE_BYTES) {
    return invalidFile(context, `File too large (max ${BRANDING_MAX_FILE_SIZE_MB}MB)`, 'FILE_TOO_LARGE', 413);
  }
  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  if (!allowedMimeTypes.some((mimeType) => mimeType === file.type)) {
    return invalidFile(context, 'Invalid file type', 'INVALID_FILE_TYPE');
  }

  try {
    const source = Buffer.from(await file.arrayBuffer());
    if (!hasMagicBytes(source, file.type)) {
      return invalidFile(context, 'Invalid file', 'INVALID_FILE_TYPE');
    }
    const limits = BRANDING_UPLOAD_LIMITS[variant];
    const processed = await sharp(source)
      .webp({ quality: 80 })
      .resize(limits.width, limits.height, { fit: 'inside', withoutEnlargement: true })
      .toBuffer();
    if (!hasMagicBytes(processed, 'image/webp')) {
      return invalidFile(context, 'Image processing failed', 'UPLOAD_FAILED');
    }

    const filename = `${randomUUID()}.webp`;
    const storageKey = brandingStorageKey(variant, filename);
    const url = `/api/settings/branding/${variant}/${filename}`;
    const previousValue = listSettings().find((setting) => setting.key === key)?.value;
    await host.assetStorage.put({ key: storageKey, data: processed, contentType: 'image/webp' });
    let setting: StoredSetting;
    try {
      setting = setSettingValue(key, url);
    } catch (error) {
      await host.assetStorage.delete(storageKey).catch(() => false);
      throw error;
    }
    const previousKey = previousBrandingStorageKey(variant, previousValue);
    if (previousKey && previousKey !== storageKey) {
      await host.assetStorage.delete(previousKey).catch(() => false);
    }
    return context.json({
      success: true as const,
      message: 'Branding file uploaded',
      data: { url, setting },
    } satisfies SettingsUploadSuccess);
  } catch {
    return context.json({ success: false as const, message: 'Image processing failed', code: 'UPLOAD_FAILED' as const }, 400);
  }
};

const serveBrandingHandlerFor = (host: SettingsServerHost) => async (context: Context) => {
  const variant = context.req.param('variant');
  const filename = context.req.param('filename');
  if (!isBrandingVariant(variant) || !filename || !validBrandingFilename(filename)) {
    return context.body('Access denied', 403);
  }
  try {
    const stored = await host.assetStorage.get(brandingStorageKey(variant, filename));
    if (!stored) return context.body('Not found', 404);
    return new Response(Buffer.from(stored.data), {
      headers: {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Type': 'image/webp',
      },
    });
  } catch {
    return context.body('Not found', 404);
  }
};

/**
 * The upload counts toward the strict per-client limit, and its request
 * budget is the file limit plus a 256 KiB multipart framing allowance; the
 * file check in the handler stays authoritative.
 */
export const SETTINGS_ROUTE_POLICIES = [
  { method: 'POST', path: '/admin/branding/logo-light', sensitive: true, bodyMaxBytes: BRANDING_MAX_FILE_SIZE_BYTES + 256 * 1024 },
  { method: 'POST', path: '/admin/branding/logo-dark', sensitive: true, bodyMaxBytes: BRANDING_MAX_FILE_SIZE_BYTES + 256 * 1024 },
  { method: 'POST', path: '/admin/branding/favicon', sensitive: true, bodyMaxBytes: BRANDING_MAX_FILE_SIZE_BYTES + 256 * 1024 },
  { method: 'POST', path: '/admin/branding/og-image', sensitive: true, bodyMaxBytes: BRANDING_MAX_FILE_SIZE_BYTES + 256 * 1024 },
] as const satisfies readonly RoutePolicy[];

export function createSettingsRoutes(host: SettingsServerHost) {
  const guard = createGuard(
    (context) => host.resolveActor(getCookie(context, host.sessionCookieName)),
    (actor, rule) => host.allows(actor.id, rule),
  );

  return new Hono()
    .get('/', publicRoute, (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { settings: listPublicSettings() },
      } satisfies PublicSettingsSuccess),
    )
    .get('/admin', guard.allow(host.access.view), (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { settings: listSettings() },
      } satisfies AdminSettingsSuccess),
    )
    .put('/admin', guard.allow(host.access.edit), jsonInput(settingsUpdateSchema), (context) => {
      const input = context.req.valid('json');
      const entries = input.entries.map((entry) => ({ ...entry, value: parseSettingValue(entry.key, entry.value) }));
      const invalid = entries.find((entry) => entry.value === undefined);
      if (invalid) {
        return context.json(
          { success: false as const, message: `Invalid value for setting "${invalid.key}"`, code: 'VALIDATION_ERROR' as const },
          400,
        );
      }
      const result = updateSettings(entries as typeof input.entries);
      if (result.status === 'stale') {
        return context.json(
          {
            success: false as const,
            message: 'Settings changed since you opened them',
            code: SETTINGS_STALE_REVISION,
            current: result.current,
          },
          409,
        );
      }
      return context.json({
        success: true as const,
        message: 'Settings saved',
        data: { settings: result.settings },
      } satisfies AdminSettingsSuccess);
    })
    .post('/admin/branding/logo-light', guard.allow(host.access.edit), uploadBrandingHandlerFor(host, 'logo-light'))
    .post('/admin/branding/logo-dark', guard.allow(host.access.edit), uploadBrandingHandlerFor(host, 'logo-dark'))
    .post('/admin/branding/favicon', guard.allow(host.access.edit), uploadBrandingHandlerFor(host, 'favicon'))
    .post('/admin/branding/og-image', guard.allow(host.access.edit), uploadBrandingHandlerFor(host, 'og-image'))
    .get('/branding/:variant/:filename', publicRoute, serveBrandingHandlerFor(host));
}
