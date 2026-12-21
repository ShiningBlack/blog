import crypto from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { VercelRequest } from '@vercel/node';

export const ALBUM_LOCKS_KEY = '_meta/album-locks.json';

export interface AlbumLockEntry {
  salt: string;
  hash: string;
  hint?: string;
}

export type AlbumLocksMap = Record<string, AlbumLockEntry>;

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const bucketName = process.env.R2_BUCKET_NAME?.trim() || '';
  const rawPublicUrl = process.env.R2_PUBLIC_URL?.trim() || '';

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName || !rawPublicUrl) {
    return null;
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicUrl: rawPublicUrl.replace(/\/+$/, ''),
  };
}

export function createR2Client(cfg: R2Config): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });
}

export function encodeKeyPath(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function sanitizeSegment(input: string, fallback: string): string {
  const cleaned = input
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/]+/g, '-')
    .replace(/\.\.+/g, '.')
    .trim()
    .slice(0, 80);

  if (!cleaned || cleaned === '.' || cleaned === '-') {
    return fallback;
  }
  return cleaned;
}

export function verifyAdminToken(req: VercelRequest): { ok: boolean; configured: boolean } {
  const expected = process.env.GALLERY_ADMIN_TOKEN?.trim() || '';
  if (!expected) {
    return { ok: false, configured: false };
  }

  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match ? match[1].trim() : '';

  if (!provided) {
    return { ok: false, configured: true };
  }

  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  const providedHash = crypto.createHash('sha256').update(provided).digest();
  return { ok: crypto.timingSafeEqual(expectedHash, providedHash), configured: true };
}

export function hashAlbumPassword(password: string, hint?: string): AlbumLockEntry {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const trimmedHint = hint?.trim();
  return trimmedHint ? { salt, hash, hint: trimmedHint } : { salt, hash };
}

export function verifyAlbumPassword(password: string, entry: AlbumLockEntry): boolean {
  if (!password || !entry.salt || !entry.hash) return false;
  try {
    const derived = crypto.scryptSync(password, entry.salt, 64);
    const stored = Buffer.from(entry.hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export async function getAlbumLocks(
  client: S3Client,
  bucketName: string,
): Promise<AlbumLocksMap> {
  try {
    const res = await client.send(
      new GetObjectCommand({
        Bucket: bucketName,
        Key: ALBUM_LOCKS_KEY,
      }),
    );
    const text = await res.Body?.transformToString('utf-8');
    if (!text) return {};
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as AlbumLocksMap;
  } catch {
    return {};
  }
}

export async function saveAlbumLocks(
  client: S3Client,
  bucketName: string,
  locks: AlbumLocksMap,
): Promise<void> {
  await client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: ALBUM_LOCKS_KEY,
      Body: JSON.stringify(locks, null, 2),
      ContentType: 'application/json; charset=utf-8',
      CacheControl: 'no-store',
    }),
  );
}
