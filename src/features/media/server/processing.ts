import sharp, { type Metadata } from 'sharp';

export const MEDIA_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

export interface ProcessedVariant {
  data: Buffer;
  width: number;
  height: number;
  bytes: number;
}

export type DerivedVariant = 'thumb' | 'medium' | 'large';

export interface ProcessedMediaImage {
  sourceMimeType: string;
  animated: boolean;
  width: number;
  height: number;
  original: ProcessedVariant;
  variants: Partial<Record<DerivedVariant, ProcessedVariant>>;
}

export type ProcessMediaResult =
  | { status: 'ok'; image: ProcessedMediaImage }
  | { status: 'too-large' }
  | { status: 'invalid' };

const MIME_BY_FORMAT: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

const VARIANT_TARGETS: ReadonlyArray<readonly [DerivedVariant, number]> = [
  ['thumb', 320],
  ['medium', 768],
  ['large', 1600],
];

function hasMagicBytes(source: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') return source.length > 3 && source[0] === 0xff && source[1] === 0xd8 && source[2] === 0xff;
  if (mimeType === 'image/png') {
    return source.length > 8 && source[0] === 0x89 && source[1] === 0x50 && source[2] === 0x4e && source[3] === 0x47;
  }
  if (mimeType === 'image/gif') return source.length > 4 && source.toString('ascii', 0, 4) === 'GIF8';
  if (mimeType === 'image/webp') {
    return source.length > 12 && source.toString('ascii', 0, 4) === 'RIFF' && source.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}

/**
 * Validates and re-encodes one uploaded image. Trust nothing from the
 * client: the declared MIME type must match both the magic bytes and the
 * format sharp decodes, the pixel data must actually decode, and metadata
 * (EXIF location/device data) is stripped by re-encoding.
 */
export async function processMediaImage(
  source: Buffer,
  declaredMimeType: string,
  maxBytes: number,
): Promise<ProcessMediaResult> {
  if (source.length > maxBytes) return { status: 'too-large' };
  if (!(MEDIA_IMAGE_MIME_TYPES as readonly string[]).includes(declaredMimeType)) return { status: 'invalid' };
  if (!hasMagicBytes(source, declaredMimeType)) return { status: 'invalid' };

  let metadata: Metadata;
  try {
    metadata = await sharp(source, { animated: true }).metadata();
  } catch {
    return { status: 'invalid' };
  }
  const sourceMimeType = metadata.format ? MIME_BY_FORMAT[metadata.format] : undefined;
  if (!sourceMimeType || sourceMimeType !== declaredMimeType || !metadata.width || !metadata.height) {
    return { status: 'invalid' };
  }

  const animated = sourceMimeType === 'image/gif' && (metadata.pages ?? 1) > 1;
  try {
    const originalInfo = animated
      ? await sharp(source, { animated: true }).rotate().webp({ quality: 85 }).toBuffer({ resolveWithObject: true })
      : await sharp(source)
          .rotate()
          .resize(2400, 2400, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 85 })
          .toBuffer({ resolveWithObject: true });
    const original: ProcessedVariant = {
      data: originalInfo.data,
      width: originalInfo.info.width,
      height: originalInfo.info.height,
      bytes: originalInfo.data.length,
    };

    const variants: Partial<Record<DerivedVariant, ProcessedVariant>> = {};
    const targets = animated
      ? VARIANT_TARGETS.filter(([name]) => name === 'thumb')
      : VARIANT_TARGETS;
    for (const [name, targetWidth] of targets) {
      if (original.width <= targetWidth) continue;
      const pipeline = animated ? sharp(source, { page: 0 }) : sharp(source);
      const info = await pipeline
        .rotate()
        .resize(targetWidth, undefined, { withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer({ resolveWithObject: true });
      variants[name] = { data: info.data, width: info.info.width, height: info.info.height, bytes: info.data.length };
    }

    return {
      status: 'ok',
      image: {
        sourceMimeType,
        animated,
        width: original.width,
        height: original.height,
        original,
        variants,
      },
    };
  } catch {
    return { status: 'invalid' };
  }
}
