import type { CollectionEntry } from 'astro:content';

export type BlogPost = CollectionEntry<'blog'>;

export function isPublished(post: BlogPost): boolean {
  if (import.meta.env.DEV) return true;
  return !post.data.draft;
}

export function sortPosts(posts: BlogPost[]): BlogPost[] {
  return [...posts].sort((a, b) => {
    if (Boolean(a.data.pinned) !== Boolean(b.data.pinned)) {
      return a.data.pinned ? -1 : 1;
    }
    return b.data.pubDate.valueOf() - a.data.pubDate.valueOf();
  });
}

export function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDotDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}.${month}.${day}`;
}

export function getReadingStats(rawBody: string | undefined): {
  words: number;
  minutes: number;
} {
  if (!rawBody) return { words: 0, minutes: 1 };
  const stripped = rawBody
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[.*?\]\(.*?\)/g, ' ')
    .replace(/\[([^\]]+)\]\(.*?\)/g, '$1')
    .replace(/[#>*_~\-|]/g, ' ');

  const cjkChars = (stripped.match(/[\u4e00-\u9fa5]/g) || []).length;
  const latinWords = (stripped.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9]+/g) || []).length;
  const totalUnits = cjkChars + latinWords;
  const minutes = Math.max(1, Math.ceil(cjkChars / 380 + latinWords / 220));
  return { words: totalUnits, minutes };
}

export function collectTags(posts: BlogPost[]): Array<{ tag: string; count: number }> {
  const map = new Map<string, number>();
  for (const post of posts) {
    for (const tag of post.data.tags ?? []) {
      map.set(tag, (map.get(tag) ?? 0) + 1);
    }
  }
  return [...map.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
}

export function collectCategories(posts: BlogPost[]): Array<{ category: string; count: number }> {
  const map = new Map<string, number>();
  for (const post of posts) {
    const category = post.data.category || '技术笔记';
    map.set(category, (map.get(category) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'zh-CN'));
}

export function groupPostsByYear(posts: BlogPost[]): Array<{ year: number; posts: BlogPost[] }> {
  const map = new Map<number, BlogPost[]>();
  for (const post of posts) {
    const year = post.data.pubDate.getFullYear();
    const list = map.get(year) ?? [];
    list.push(post);
    map.set(year, list);
  }
  return [...map.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, yearPosts]) => ({ year, posts: sortPosts(yearPosts) }));
}

export function getSiteStats(posts: BlogPost[]): {
  postCount: number;
  categoryCount: number;
  tagCount: number;
  totalWords: number;
  totalWordsLabel: string;
  lastUpdated: string;
} {
  const categories = collectCategories(posts);
  const tags = collectTags(posts);
  let totalWords = 0;
  let latestTime = 0;

  for (const post of posts) {
    totalWords += getReadingStats(post.body).words;
    const t = (post.data.updatedDate ?? post.data.pubDate).valueOf();
    if (t > latestTime) latestTime = t;
  }

  const totalWordsLabel =
    totalWords >= 10000
      ? `${(totalWords / 10000).toFixed(1)}万`
      : totalWords >= 1000
        ? `${(totalWords / 1000).toFixed(1)}k`
        : `${totalWords}`;

  const lastUpdated = latestTime > 0 ? formatDate(new Date(latestTime)) : '暂无';

  return {
    postCount: posts.length,
    categoryCount: categories.length,
    tagCount: tags.length,
    totalWords,
    totalWordsLabel,
    lastUpdated,
  };
}

export interface HeatmapCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export function getWritingHeatmap(
  posts: BlogPost[],
  weeks = 26,
): {
  cells: HeatmapCell[];
  recentCount: number;
  monthLabels: Array<{ col: number; label: string }>;
} {
  const countsByDate = new Map<string, number>();
  for (const post of posts) {
    const key = formatDate(post.data.pubDate);
    countsByDate.set(key, (countsByDate.get(key) ?? 0) + 1);
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Align end to Saturday of current week (or end today on the last column)
  const dayOfWeek = today.getDay(); // 0=Sun..6=Sat
  const totalDays = weeks * 7;
  const start = new Date(today);
  start.setDate(today.getDate() - (totalDays - 1 - (6 - dayOfWeek)));

  const cells: HeatmapCell[] = [];
  const monthLabels: Array<{ col: number; label: string }> = [];
  let recentCount = 0;
  let lastMonth = -1;

  for (let i = 0; i < totalDays; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const col = Math.floor(i / 7);
    const row = i % 7;

    if (row === 0 && d.getMonth() !== lastMonth && d <= today) {
      lastMonth = d.getMonth();
      monthLabels.push({ col, label: `${d.getMonth() + 1}月` });
    }

    const key = formatDate(d);
    const isFuture = d > today;
    const count = isFuture ? 0 : (countsByDate.get(key) ?? 0);
    if (!isFuture) recentCount += count;

    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (count === 1) level = 2;
    else if (count === 2) level = 3;
    else if (count >= 3) level = 4;

    cells.push({ date: key, count, level });
  }

  return { cells, recentCount, monthLabels };
}

export function getRelatedPosts(post: BlogPost, allPosts: BlogPost[], limit = 4): BlogPost[] {
  const targetTags = new Set(post.data.tags ?? []);
  const targetCategory = post.data.category;

  return allPosts
    .filter((candidate) => candidate.id !== post.id)
    .map((candidate) => {
      let score = candidate.data.category === targetCategory ? 2 : 0;
      for (const tag of candidate.data.tags ?? []) {
        if (targetTags.has(tag)) score += 3;
      }
      return { candidate, score };
    })
    .sort((a, b) => b.score - a.score || b.candidate.data.pubDate.valueOf() - a.candidate.data.pubDate.valueOf())
    .slice(0, limit)
    .map((item) => item.candidate);
}
