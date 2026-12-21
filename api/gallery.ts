import { HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  createR2Client,
  encodeKeyPath,
  getAlbumLocks,
  getR2Config,
  verifyAdminToken,
  verifyAlbumPassword,
  type AlbumLocksMap,
} from './_r2.js';

const IMAGE_EXT_RE = /\.(webp|jpe?g|png|gif|avif)$/i;
const UNIQUE_PREFIX_RE = /^\d{13}-[0-9a-f]{4}-/i;
const DEFAULT_ALBUM = '日常';
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 60;

interface R2ObjectItem {
  Key?: string;
  Size?: number;
  LastModified?: Date;
}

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
  latestModified: string;
  locked: boolean;
  hint?: string;
}

async function listObjects(
  client: ReturnType<typeof createR2Client>,
  bucket: string,
  prefix: string,
  delimiter?: string,
) {
  const contents: R2ObjectItem[] = [];
  const prefixes: string[] = [];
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
      contents.push(...res.Contents);
    }
    if (res.CommonPrefixes) {
      for (const cp of res.CommonPrefixes) {
        if (cp.Prefix) prefixes.push(cp.Prefix);
      }
    }

    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);

  return { contents, prefixes };
}

async function objectExists(
  client: ReturnType<typeof createR2Client>,
  bucket: string,
  key: string,
): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch {
    return false;
  }
}

function getFriendlyName(relPath: string): string {
  const baseName = relPath.split('/').pop() || relPath;
  const cleaned = baseName.replace(UNIQUE_PREFIX_RE, '').replace(IMAGE_EXT_RE, '');
  return cleaned || baseName;
}

function sortObjectsNewest(items: R2ObjectItem[]): R2ObjectItem[] {
  return [...items].sort((a, b) => {
    const aTime = a.LastModified ? a.LastModified.toISOString() : '';
    const bTime = b.LastModified ? b.LastModified.toISOString() : '';
    if (aTime !== bTime) return bTime.localeCompare(aTime);
    return (b.Key || '').localeCompare(a.Key || '');
  });
}

async function handleAlbumsMode(
  client: ReturnType<typeof createR2Client>,
  bucketName: string,
  publicUrl: string,
  locks: AlbumLocksMap,
) {
  const { contents: rootContents, prefixes } = await listObjects(client, bucketName, 'albums/', '/');

  const albumEntries: Array<{ name: string; extraItems: R2ObjectItem[]; prefix?: string }> = [];
  const rootImages = rootContents.filter(
    (obj) => obj.Key && (obj.Size ?? 0) > 0 && IMAGE_EXT_RE.test(obj.Key),
  );

  let hasDefaultPrefix = false;
  for (const p of prefixes) {
    const name = p.slice('albums/'.length).replace(/\/+$/, '');
    if (!name) continue;
    if (name === DEFAULT_ALBUM) {
      hasDefaultPrefix = true;
      albumEntries.push({ name, extraItems: rootImages, prefix: p });
    } else {
      albumEntries.push({ name, extraItems: [], prefix: p });
    }
  }

  if (rootImages.length > 0 && !hasDefaultPrefix) {
    albumEntries.push({ name: DEFAULT_ALBUM, extraItems: rootImages });
  }

  const albumsRaw = await Promise.all(
    albumEntries.map(async (entry): Promise<GalleryAlbum | null> => {
      const listed = entry.prefix
        ? (await listObjects(client, bucketName, entry.prefix)).contents
        : [];
      const valid = [...entry.extraItems, ...listed].filter(
        (obj) => obj.Key && (obj.Size ?? 0) > 0 && IMAGE_EXT_RE.test(obj.Key),
      );
      if (valid.length === 0) return null;

      const sorted = sortObjectsNewest(valid);
      const newest = sorted[0];
      const newestKey = newest.Key!;
      const relPath = newestKey.slice('albums/'.length);
      const lockEntry = locks[entry.name];
      const isLocked = Boolean(lockEntry);

      let cover = '';
      if (!isLocked) {
        const thumbCandidate = `thumbs/${relPath}`;
        const hasThumb = await objectExists(client, bucketName, thumbCandidate);
        cover = `${publicUrl}/${encodeKeyPath(hasThumb ? thumbCandidate : newestKey)}`;
      }

      return {
        name: entry.name,
        count: sorted.length,
        cover,
        latestModified: newest.LastModified ? newest.LastModified.toISOString() : '',
        locked: isLocked,
        hint: lockEntry?.hint || '',
      };
    }),
  );

  const albums = albumsRaw
    .filter((a): a is GalleryAlbum => a !== null)
    .sort((a, b) => {
      if (a.latestModified !== b.latestModified) {
        return b.latestModified.localeCompare(a.latestModified);
      }
      return a.name.localeCompare(b.name, 'zh-CN');
    });

  const totalPhotos = albums.reduce((sum, a) => sum + a.count, 0);

  return {
    configured: true,
    mode: 'albums' as const,
    albums,
    totalPhotos,
  };
}

async function handleAlbumMode(
  client: ReturnType<typeof createR2Client>,
  bucketName: string,
  publicUrl: string,
  album: string,
  page: number,
  limit: number,
  locks: AlbumLocksMap,
  req: VercelRequest,
  res: VercelResponse,
) {
  const lockEntry = locks[album];
  if (lockEntry) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('CDN-Cache-Control', 'no-store');

    const isAdmin = verifyAdminToken(req).ok;
    const rawHeaderPwd = typeof req.headers['x-album-password'] === 'string'
      ? req.headers['x-album-password']
      : '';
    let providedPwd = '';
    if (rawHeaderPwd) {
      try {
        providedPwd = decodeURIComponent(rawHeaderPwd);
      } catch {
        providedPwd = rawHeaderPwd;
      }
    }

    const isUnlocked = isAdmin || verifyAlbumPassword(providedPwd, lockEntry);
    if (!isUnlocked) {
      return {
        configured: true,
        mode: 'album' as const,
        album,
        locked: true,
        unlocked: false,
        hint: lockEntry.hint || '',
        photos: [],
        page: 1,
        limit,
        total: 0,
        totalPages: 1,
        hasMore: false,
      };
    }
  }
  const albumPrefix = `albums/${album}/`;
  const thumbPrefix = `thumbs/${album}/`;

  const [albumList, thumbList, rootList] = await Promise.all([
    listObjects(client, bucketName, albumPrefix),
    listObjects(client, bucketName, thumbPrefix),
    album === DEFAULT_ALBUM ? listObjects(client, bucketName, 'albums/', '/') : Promise.resolve(null),
  ]);

  const thumbSet = new Set<string>();
  for (const obj of thumbList.contents) {
    if (obj.Key && (obj.Size ?? 0) > 0) {
      thumbSet.add(obj.Key.slice('thumbs/'.length));
    }
  }

  let rawObjects = albumList.contents;
  if (rootList) {
    const rootImages = rootList.contents.filter(
      (obj) => obj.Key && (obj.Size ?? 0) > 0 && IMAGE_EXT_RE.test(obj.Key),
    );
    if (rootImages.length > 0) {
      const rootThumbs = await listObjects(client, bucketName, 'thumbs/', '/');
      for (const obj of rootThumbs.contents) {
        if (obj.Key && (obj.Size ?? 0) > 0) {
          thumbSet.add(obj.Key.slice('thumbs/'.length));
        }
      }
      rawObjects = [...rootImages, ...rawObjects];
    }
  }

  const validObjects = sortObjectsNewest(
    rawObjects.filter((obj) => obj.Key && (obj.Size ?? 0) > 0 && IMAGE_EXT_RE.test(obj.Key)),
  );

  const total = validObjects.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * limit;
  const slice = validObjects.slice(start, start + limit);

  const photos: GalleryPhoto[] = slice.map((obj) => {
    const key = obj.Key!;
    const relPath = key.slice('albums/'.length);
    const hasThumb = thumbSet.has(relPath);
    const thumbKey = hasThumb ? `thumbs/${relPath}` : null;

    return {
      key,
      thumbKey,
      album,
      name: getFriendlyName(relPath),
      url: `${publicUrl}/${encodeKeyPath(key)}`,
      thumbUrl: thumbKey ? `${publicUrl}/${encodeKeyPath(thumbKey)}` : `${publicUrl}/${encodeKeyPath(key)}`,
      size: obj.Size ?? 0,
      lastModified: obj.LastModified ? obj.LastModified.toISOString() : '',
    };
  });

  return {
    configured: true,
    mode: 'album' as const,
    album,
    locked: Boolean(lockEntry),
    unlocked: true,
    hint: lockEntry?.hint || '',
    photos,
    page: safePage,
    limit,
    total,
    totalPages,
    hasMore: safePage < totalPages,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const isRefresh = req.query.refresh === '1';
  if (isRefresh) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('CDN-Cache-Control', 'no-store');
  } else {
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  }

  const cfg = getR2Config();
  if (!cfg) {
    return res.status(200).json({
      configured: false,
      mode: 'albums',
      albums: [],
      photos: [],
      totalPhotos: 0,
    });
  }

  const rawAlbum = typeof req.query.album === 'string' ? req.query.album.trim() : '';
  if (rawAlbum && (rawAlbum.includes('..') || rawAlbum.includes('/'))) {
    return res.status(400).json({ error: 'Invalid album name.' });
  }

  const rawPage = Number.parseInt(String(req.query.page || '1'), 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

  const rawLimit = Number.parseInt(String(req.query.limit || String(DEFAULT_LIMIT)), 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MAX_LIMIT, Math.max(1, rawLimit))
    : DEFAULT_LIMIT;

  try {
    const client = createR2Client(cfg);
    const locks = await getAlbumLocks(client, cfg.bucketName);

    if (rawAlbum) {
      const payload = await handleAlbumMode(
        client,
        cfg.bucketName,
        cfg.publicUrl,
        rawAlbum,
        page,
        limit,
        locks,
        req,
        res,
      );
      return res.status(200).json(payload);
    }

    const payload = await handleAlbumsMode(client, cfg.bucketName, cfg.publicUrl, locks);
    return res.status(200).json(payload);
  } catch (err) {
    console.error('Gallery list error:', err);
    return res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list gallery objects.',
    });
  }
}
