import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createR2Client, encodeKeyPath, getR2Config } from './_r2.js';

const IMAGE_EXT_RE = /\.(webp|jpe?g|png|gif|avif)$/i;
const UNIQUE_PREFIX_RE = /^\d{13}-[0-9a-f]{4}-/i;

interface GalleryPhoto {
  key: string;
  thumbKey: string | null;
  album: string;
  name: string;
  url: string;
  thumbUrl: string;
  size: number;
  lastModified: string;
}

interface GalleryAlbum {
  name: string;
  count: number;
  cover: string;
}

async function listAllObjects(
  client: ReturnType<typeof createR2Client>,
  bucket: string,
  prefix: string,
) {
  const items: Array<{ Key?: string; Size?: number; LastModified?: Date }> = [];
  let continuationToken: string | undefined;

  do {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
        MaxKeys: 1000,
      }),
    );

    if (res.Contents) {
      items.push(...res.Contents);
    }

    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);

  return items;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const isRefresh = req.query.refresh === '1';
  res.setHeader(
    'Cache-Control',
    isRefresh ? 'no-store' : 'public, s-maxage=60, stale-while-revalidate=300',
  );

  const cfg = getR2Config();
  if (!cfg) {
    return res.status(200).json({
      configured: false,
      albums: [],
      photos: [],
      total: 0,
    });
  }

  try {
    const client = createR2Client(cfg);
    const [albumObjects, thumbObjects] = await Promise.all([
      listAllObjects(client, cfg.bucketName, 'albums/'),
      listAllObjects(client, cfg.bucketName, 'thumbs/'),
    ]);

    const thumbSet = new Set<string>();
    for (const obj of thumbObjects) {
      if (obj.Key && (obj.Size ?? 0) > 0) {
        thumbSet.add(obj.Key.slice('thumbs/'.length));
      }
    }

    const photos: GalleryPhoto[] = [];
    for (const obj of albumObjects) {
      const key = obj.Key;
      const size = obj.Size ?? 0;
      if (!key || size <= 0 || !IMAGE_EXT_RE.test(key)) continue;

      const relPath = key.slice('albums/'.length);
      if (!relPath) continue;

      const slashIdx = relPath.indexOf('/');
      const album = slashIdx === -1 ? '日常' : relPath.slice(0, slashIdx) || '日常';
      const rawName = slashIdx === -1 ? relPath : relPath.slice(slashIdx + 1);
      const baseName = rawName.split('/').pop() || rawName;
      const friendlyName = baseName
        .replace(UNIQUE_PREFIX_RE, '')
        .replace(IMAGE_EXT_RE, '');

      const hasThumb = thumbSet.has(relPath);
      const thumbKey = hasThumb ? `thumbs/${relPath}` : null;
      const url = `${cfg.publicUrl}/${encodeKeyPath(key)}`;
      const thumbUrl = thumbKey ? `${cfg.publicUrl}/${encodeKeyPath(thumbKey)}` : url;

      photos.push({
        key,
        thumbKey,
        album,
        name: friendlyName || baseName,
        url,
        thumbUrl,
        size,
        lastModified: obj.LastModified ? obj.LastModified.toISOString() : '',
      });
    }

    photos.sort((a, b) => {
      if (a.lastModified !== b.lastModified) {
        return b.lastModified.localeCompare(a.lastModified);
      }
      return b.key.localeCompare(a.key);
    });

    const albumMap = new Map<string, GalleryAlbum>();
    for (const photo of photos) {
      const existing = albumMap.get(photo.album);
      if (existing) {
        existing.count += 1;
      } else {
        albumMap.set(photo.album, {
          name: photo.album,
          count: 1,
          cover: photo.thumbUrl,
        });
      }
    }

    const albums = [...albumMap.values()];

    return res.status(200).json({
      configured: true,
      albums,
      photos,
      total: photos.length,
    });
  } catch (err) {
    console.error('Gallery list error:', err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list gallery objects.',
    });
  }
}
