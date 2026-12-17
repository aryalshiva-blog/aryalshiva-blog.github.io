import type { CollectionEntry } from 'astro:content';

export type BlogPost = CollectionEntry<'blog'>;

export function sortPostsNewestFirst(posts: BlogPost[]): BlogPost[] {
  return [...posts].sort(
    (a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf()
  );
}

export function stripMarkdown(text: string): string {
  return (text || '')
    .replace(/^---[\s\S]*?---/, '')
    .replace(/[#*_`~>\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getExcerpt(body: string | undefined, maxLength = 175): string {
  const clean = stripMarkdown(body || '');
  if (clean.length <= maxLength) return clean;
  const sliced = clean.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim() + '…';
}

export function getReadingTimeMinutes(body: string | undefined): number {
  const clean = stripMarkdown(body || '');
  if (!clean) return 1;
  const words = clean.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 180));
}

export function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatMonthName(monthIndex: number): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long' }).format(
    new Date(2020, monthIndex, 1)
  );
}

export interface ArchiveMonth {
  monthIndex: number;
  monthLabel: string;
  posts: {
    id: string;
    title: string;
    dateShort: string;
  }[];
}

export interface ArchiveYear {
  year: number;
  count: number;
  months: ArchiveMonth[];
}

export function buildArchiveTree(posts: BlogPost[]): ArchiveYear[] {
  const sorted = sortPostsNewestFirst(posts);
  const yearMap = new Map<number, Map<number, BlogPost[]>>();

  for (const post of sorted) {
    const d = post.data.pubDate;
    const year = d.getFullYear();
    const month = d.getMonth();
    if (!yearMap.has(year)) yearMap.set(year, new Map());
    const monthMap = yearMap.get(year)!;
    if (!monthMap.has(month)) monthMap.set(month, []);
    monthMap.get(month)!.push(post);
  }

  return Array.from(yearMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, monthMap]) => {
      const months: ArchiveMonth[] = Array.from(monthMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([monthIndex, mPosts]) => ({
          monthIndex,
          monthLabel: formatMonthName(monthIndex),
          posts: mPosts.map((p) => ({
            id: p.id,
            title: p.data.title,
            dateShort: new Intl.DateTimeFormat('en-US', {
              month: 'short',
              day: 'numeric',
            }).format(p.data.pubDate),
          })),
        }));

      const count = months.reduce((acc, m) => acc + m.posts.length, 0);
      return { year, count, months };
    });
}
