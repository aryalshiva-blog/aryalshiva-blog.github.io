import type { CollectionEntry } from 'astro:content';

export type BlogPost = CollectionEntry<'blog'>;

const NEPALI_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];

const NEPALI_MONTHS = [
  'जनवरी',
  'फेब्रुअरी',
  'मार्च',
  'अप्रिल',
  'मे',
  'जुन',
  'जुलाई',
  'अगस्ट',
  'सेप्टेम्बर',
  'अक्टोबर',
  'नोभेम्बर',
  'डिसेम्बर',
];

export function toNepaliDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => NEPALI_DIGITS[Number(d)] ?? d);
}

/**
 * Split a trailing parenthetical genre from a title so it can be rendered
 * in smaller, refined text beside the main title (e.g. "बैँशालु मन-२ (कथा)").
 */
export function splitTitleGenre(title: string): {
  mainTitle: string;
  genre: string | null;
} {
  const match = title.match(/^(.*?)\s*(\([^()]{1,28}\))\s*$/);
  if (match && match[1].trim().length > 0) {
    return { mainTitle: match[1].trim(), genre: match[2].trim() };
  }
  return { mainTitle: title, genre: null };
}

export function sortPostsNewestFirst(posts: BlogPost[]): BlogPost[] {
  return [...posts].sort(
    (a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf()
  );
}

export function stripMarkdown(text: string): string {
  return (text || '')
    .replace(/^---[\s\S]*?---/, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_`~>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getExcerpt(body: string | undefined, maxLength = 175): string {
  const clean = stripMarkdown(body || '');
  if (clean.length <= maxLength) return clean;
  const sliced = clean.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  return (
    (lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim() +
    '…'
  );
}

export function getReadingTimeMinutes(body: string | undefined): number {
  const clean = stripMarkdown(body || '');
  if (!clean) return 1;
  const words = clean.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 180));
}

export function formatDate(date: Date): string {
  const day = toNepaliDigits(date.getDate());
  const month = NEPALI_MONTHS[date.getMonth()] || '';
  const year = toNepaliDigits(date.getFullYear());
  return `${day} ${month} ${year}`;
}

export function formatMonthName(monthIndex: number): string {
  return NEPALI_MONTHS[monthIndex] || '';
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
            dateShort: `${toNepaliDigits(p.data.pubDate.getDate())} ${NEPALI_MONTHS[p.data.pubDate.getMonth()] || ''}`,
          })),
        }));

      const count = months.reduce((acc, m) => acc + m.posts.length, 0);
      return { year, count, months };
    });
}
