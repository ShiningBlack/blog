import crypto from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  createR2Client,
  encodeKeyPath,
  getR2Config,
  sanitizeSegment,
  verifyAdminToken,
} from './_r2.js';

const SAFE_EXT_RE = /\.(webp|jpe?g|png|gif|avif)$/i;

function parseBody(body: VercelRequest['body']): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = verifyAdminToken(req);
  if (!auth.configured) {
    return res.status(503).json({
      error: 'Missing GALLERY_ADMIN_TOKEN in Vercel environment variables.',
    });
  }
  if (!auth.ok) {
    return res.status(401).json({ error: '管理口令不正确' });
  }

  const body = parseBody(req.body);
  const action = typeof body.action === 'string' ? body.action : '';

  if (action === 'verify') {
    return res.status(200).json({ ok: true, configured: Boolean(getR2Config()) });
  }

  const cfg = getR2Config();
  if (!cfg) {
    return res.status(503).json({
      error: 'R2 环境变量尚未配置完整，请在 Vercel 项目设置中补充。',
    });
  }

  const client = createR2Client(cfg);

  if (action === 'presign') {
    const album = sanitizeSegment(typeof body.album === 'string' ? body.album : '', '日常');
    const rawFile = sanitizeSegment(
      typeof body.filename === 'string' ? body.filename : '',
      'photo.webp',
    );
    const contentType =
      typeof body.contentType === 'string' && body.contentType.startsWith('image/')
        ? body.contentType
        : 'image/webp';

    const extMatch = rawFile.match(SAFE_EXT_RE);
    const stem = rawFile.replace(/\.[^.]+$/, '') || 'photo';
    const ext = contentType === 'image/webp' ? '.webp' : (extMatch ? extMatch[0].toLowerCase() : '.webp');
    const finalFile = `${stem}${ext}`;

    const uniqueName = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}-${finalFile}`;
    const fullKey = `albums/${album}/${uniqueName}`;
    const thumbKey = `thumbs/${album}/${uniqueName}`;
    const cacheControl = 'public, max-age=31536000, immutable';

    try {
      const [fullPutUrl, thumbPutUrl] = await Promise.all([
        getSignedUrl(
          client,
          new PutObjectCommand({
            Bucket: cfg.bucketName,
            Key: fullKey,
            ContentType: contentType,
            CacheControl: cacheControl,
          }),
          { expiresIn: 300 },
        ),
        getSignedUrl(
          client,
          new PutObjectCommand({
            Bucket: cfg.bucketName,
            Key: thumbKey,
            ContentType: contentType,
            CacheControl: cacheControl,
          }),
          { expiresIn: 300 },
        ),
      ]);

      return res.status(200).json({
        fullKey,
        thumbKey,
        fullPutUrl,
        thumbPutUrl,
        url: `${cfg.publicUrl}/${encodeKeyPath(fullKey)}`,
        thumbUrl: `${cfg.publicUrl}/${encodeKeyPath(thumbKey)}`,
      });
    } catch (err) {
      console.error('Presign error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate upload URL.',
      });
    }
  }

  if (action === 'delete') {
    const key = typeof body.key === 'string' ? body.key : '';
    if (!key || !key.startsWith('albums/') || key.includes('..')) {
      return res.status(400).json({ error: 'Invalid photo key.' });
    }

    const rawThumbKey = typeof body.thumbKey === 'string' ? body.thumbKey : '';
    const thumbKey =
      rawThumbKey && rawThumbKey.startsWith('thumbs/') && !rawThumbKey.includes('..')
        ? rawThumbKey
        : key.replace(/^albums\//, 'thumbs/');

    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: cfg.bucketName,
          Key: key,
        }),
      );

      await client
        .send(
          new DeleteObjectCommand({
            Bucket: cfg.bucketName,
            Key: thumbKey,
          }),
        )
        .catch(() => undefined);

      return res.status(200).json({ ok: true });
    } catch (err) {
      console.error('Delete error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete photo.',
      });
    }
  }

  return res.status(400).json({ error: 'Unsupported action' });
}
