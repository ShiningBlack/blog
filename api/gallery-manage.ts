import crypto from 'node:crypto';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  createR2Client,
  encodeKeyPath,
  getAlbumLocks,
  getR2Config,
  hashAlbumPassword,
  sanitizeSegment,
  saveAlbumLocks,
  verifyAdminToken,
} from './_r2.js';

const SAFE_EXT_RE = /\.(webp|jpe?g|png|gif|avif)$/i;
const IMAGE_EXT_RE = /\.(webp|jpe?g|png|gif|avif)$/i;

async function listAllKeys(
  client: ReturnType<typeof createR2Client>,
  bucket: string,
  prefix: string,
  delimiter?: string,
): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        Delimiter: delimiter,
        ContinuationToken: continuationToken,
        MaxKeys: 1000,
      }),
    );
    if (res.Contents) {
      for (const obj of res.Contents) {
        if (obj.Key && (obj.Size ?? 0) > 0 && IMAGE_EXT_RE.test(obj.Key)) {
          keys.push(obj.Key);
        }
      }
    }
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);
  return keys;
}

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

  if (action === 'presign-media') {
    const rawFile = sanitizeSegment(
      typeof body.filename === 'string' ? body.filename : '',
      'image.webp',
    );
    const contentType =
      typeof body.contentType === 'string' && body.contentType.startsWith('image/')
        ? body.contentType
        : 'image/webp';

    const extMatch = rawFile.match(SAFE_EXT_RE);
    const stem = rawFile.replace(/\.[^.]+$/, '') || 'image';
    const ext = contentType === 'image/webp' ? '.webp' : (extMatch ? extMatch[0].toLowerCase() : '.webp');
    const finalFile = `${stem}${ext}`;

    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const uniqueName = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}-${finalFile}`;
    const key = `media/${ym}/${uniqueName}`;
    const cacheControl = 'public, max-age=31536000, immutable';

    try {
      const putUrl = await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: cfg.bucketName,
          Key: key,
          ContentType: contentType,
          CacheControl: cacheControl,
        }),
        { expiresIn: 300 },
      );

      return res.status(200).json({
        key,
        putUrl,
        url: `${cfg.publicUrl}/${encodeKeyPath(key)}`,
      });
    } catch (err) {
      console.error('Presign media error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate media upload URL.',
      });
    }
  }

  if (action === 'list-media') {
    try {
      const items: Array<{ key: string; name: string; url: string; lastModified: string; size: number }> = [];
      let continuationToken: string | undefined;
      do {
        const res = await client.send(
          new ListObjectsV2Command({
            Bucket: cfg.bucketName,
            Prefix: 'media/',
            ContinuationToken: continuationToken,
            MaxKeys: 1000,
          }),
        );
        if (res.Contents) {
          for (const obj of res.Contents) {
            if (!obj.Key || (obj.Size ?? 0) <= 0 || !IMAGE_EXT_RE.test(obj.Key)) continue;
            const rawName = obj.Key.split('/').pop() || obj.Key;
            items.push({
              key: obj.Key,
              name: rawName.replace(/^\d{13}-[0-9a-f]{4}-/i, ''),
              url: `${cfg.publicUrl}/${encodeKeyPath(obj.Key)}`,
              lastModified: obj.LastModified ? obj.LastModified.toISOString() : '',
              size: obj.Size ?? 0,
            });
          }
        }
        continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (continuationToken);

      items.sort((a, b) => {
        if (a.lastModified !== b.lastModified) return b.lastModified.localeCompare(a.lastModified);
        return b.key.localeCompare(a.key);
      });

      return res.status(200).json({ ok: true, items: items.slice(0, 200) });
    } catch (err) {
      console.error('List media error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : '获取文章图床列表失败',
      });
    }
  }

  if (action === 'delete-media') {
    const key = typeof body.key === 'string' ? body.key : '';
    if (!key || !key.startsWith('media/') || key.includes('..')) {
      return res.status(400).json({ error: '无效的媒体路径' });
    }
    try {
      await client.send(new DeleteObjectCommand({ Bucket: cfg.bucketName, Key: key }));
      return res.status(200).json({ ok: true });
    } catch (err) {
      console.error('Delete media error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : '删除媒体失败',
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

  if (action === 'move') {
    const rawTarget = typeof body.targetAlbum === 'string' ? body.targetAlbum.trim() : '';
    const targetAlbum = rawTarget ? sanitizeSegment(rawTarget, '') : '';
    if (!targetAlbum) {
      return res.status(400).json({ error: '请输入有效的目标相册名称' });
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    const items = rawItems
      .filter((it): it is { key: string; thumbKey?: string | null } => {
        if (!it || typeof it !== 'object') return false;
        const k = (it as { key?: unknown }).key;
        return typeof k === 'string' && k.startsWith('albums/') && !k.includes('..');
      })
      .slice(0, 100);

    if (items.length === 0) {
      return res.status(400).json({ error: '没有可转移的照片' });
    }

    let moved = 0;
    let skipped = 0;
    let failed = 0;
    const errors: string[] = [];

    const moveOne = async (item: { key: string; thumbKey?: string | null }) => {
      const fileName = item.key.split('/').pop();
      if (!fileName) {
        failed += 1;
        return;
      }

      const destFullKey = `albums/${targetAlbum}/${fileName}`;
      const destThumbKey = `thumbs/${targetAlbum}/${fileName}`;

      if (destFullKey === item.key) {
        skipped += 1;
        return;
      }

      try {
        await client.send(
          new CopyObjectCommand({
            Bucket: cfg.bucketName,
            CopySource: `${cfg.bucketName}/${encodeKeyPath(item.key)}`,
            Key: destFullKey,
            MetadataDirective: 'COPY',
          }),
        );
        await client.send(
          new DeleteObjectCommand({
            Bucket: cfg.bucketName,
            Key: item.key,
          }),
        );

        const srcThumbKey =
          typeof item.thumbKey === 'string' &&
          item.thumbKey.startsWith('thumbs/') &&
          !item.thumbKey.includes('..')
            ? item.thumbKey
            : item.key.replace(/^albums\//, 'thumbs/');

        if (srcThumbKey !== destThumbKey) {
          await client
            .send(
              new CopyObjectCommand({
                Bucket: cfg.bucketName,
                CopySource: `${cfg.bucketName}/${encodeKeyPath(srcThumbKey)}`,
                Key: destThumbKey,
                MetadataDirective: 'COPY',
              }),
            )
            .then(() =>
              client.send(
                new DeleteObjectCommand({
                  Bucket: cfg.bucketName,
                  Key: srcThumbKey,
                }),
              ),
            )
            .catch(() => undefined);
        }

        moved += 1;
      } catch (err) {
        failed += 1;
        errors.push(err instanceof Error ? err.message : `Failed to move ${fileName}`);
      }
    };

    let cursor = 0;
    const concurrency = Math.min(4, items.length);
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (cursor < items.length) {
          const idx = cursor++;
          await moveOne(items[idx]);
        }
      }),
    );

    return res.status(failed > 0 && moved === 0 ? 500 : 200).json({
      ok: failed === 0 || moved > 0,
      targetAlbum,
      moved,
      skipped,
      failed,
      errors,
    });
  }

  if (action === 'set-album-password') {
    const rawAlbum = typeof body.album === 'string' ? body.album.trim() : '';
    const album = rawAlbum ? sanitizeSegment(rawAlbum, '') : '';
    if (!album) {
      return res.status(400).json({ error: '无效的相册名称' });
    }

    const password = typeof body.password === 'string' ? body.password.trim() : '';
    const hint = typeof body.hint === 'string' ? body.hint.trim().slice(0, 80) : '';

    try {
      const locks = await getAlbumLocks(client, cfg.bucketName);
      if (password) {
        locks[album] = hashAlbumPassword(password, hint);
      } else {
        delete locks[album];
      }
      await saveAlbumLocks(client, cfg.bucketName, locks);

      return res.status(200).json({
        ok: true,
        album,
        locked: Boolean(password),
        hint: password ? hint : '',
      });
    } catch (err) {
      console.error('Set album password error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : '保存相册密码失败',
      });
    }
  }

  if (action === 'rename-album') {
    const rawOld = typeof body.oldAlbum === 'string' ? body.oldAlbum.trim() : '';
    const rawNew = typeof body.newAlbum === 'string' ? body.newAlbum.trim() : '';
    const oldAlbum = rawOld ? sanitizeSegment(rawOld, '') : '';
    const newAlbum = rawNew ? sanitizeSegment(rawNew, '') : '';

    if (!oldAlbum || !newAlbum) {
      return res.status(400).json({ error: '请输入有效的相册名称' });
    }
    if (oldAlbum === newAlbum) {
      return res.status(400).json({ error: '新相册名称与原名称相同' });
    }

    try {
      const keys = await listAllKeys(client, cfg.bucketName, `albums/${oldAlbum}/`);
      if (oldAlbum === '日常') {
        const rootKeys = await listAllKeys(client, cfg.bucketName, 'albums/', '/');
        keys.push(...rootKeys);
      }

      let moved = 0;
      let failed = 0;
      let cursor = 0;
      const concurrency = Math.min(4, Math.max(1, keys.length));

      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (cursor < keys.length) {
            const key = keys[cursor++];
            const fileName = key.split('/').pop();
            if (!fileName) {
              failed += 1;
              continue;
            }
            const destFullKey = `albums/${newAlbum}/${fileName}`;
            const destThumbKey = `thumbs/${newAlbum}/${fileName}`;
            const srcThumbKey = key.replace(/^albums\//, 'thumbs/');

            try {
              await client.send(
                new CopyObjectCommand({
                  Bucket: cfg.bucketName,
                  CopySource: `${cfg.bucketName}/${encodeKeyPath(key)}`,
                  Key: destFullKey,
                  MetadataDirective: 'COPY',
                }),
              );
              await client.send(
                new DeleteObjectCommand({
                  Bucket: cfg.bucketName,
                  Key: key,
                }),
              );

              await client
                .send(
                  new CopyObjectCommand({
                    Bucket: cfg.bucketName,
                    CopySource: `${cfg.bucketName}/${encodeKeyPath(srcThumbKey)}`,
                    Key: destThumbKey,
                    MetadataDirective: 'COPY',
                  }),
                )
                .then(() =>
                  client.send(
                    new DeleteObjectCommand({
                      Bucket: cfg.bucketName,
                      Key: srcThumbKey,
                    }),
                  ),
                )
                .catch(() => undefined);

              moved += 1;
            } catch {
              failed += 1;
            }
          }
        }),
      );

      const locks = await getAlbumLocks(client, cfg.bucketName);
      if (locks[oldAlbum]) {
        locks[newAlbum] = locks[oldAlbum];
        delete locks[oldAlbum];
        await saveAlbumLocks(client, cfg.bucketName, locks);
      }

      return res.status(failed > 0 && moved === 0 ? 500 : 200).json({
        ok: failed === 0 || moved > 0,
        oldAlbum,
        newAlbum,
        moved,
        failed,
      });
    } catch (err) {
      console.error('Rename album error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : '重命名相册失败',
      });
    }
  }

  return res.status(400).json({ error: 'Unsupported action' });
}
