#!/usr/bin/env node
/**
 * Idempotent daily sync from https://aryalshiva.blogspot.com Atom JSON feed.
 *
 * - Requires zero credentials or secrets (reads the public Blogger Atom feed).
 * - Works even when the Blogspot HTML theme redirects visitors to GitHub Pages.
 * - Preserves UTF-8 Nepali Unicode (Devanagari) and cleans messy Blogger/Word HTML.
 * - Only writes new or changed Markdown files; never deletes existing posts.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BLOG_URL = 'https://aryalshiva.blogspot.com';
const FEED_BASE = `${BLOG_URL}/feeds/posts/default?alt=json&max-results=500`;
const CONTENT_DIR = path.join(ROOT, 'src', 'content', 'blog');

function decodeHtmlEntities(str) {
  if (!str) return '';
  const named = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&mdash;': '—',
    '&ndash;': '–',
    '&hellip;': '…',
    '&lsquo;': '‘',
    '&rsquo;': '’',
    '&ldquo;': '“',
    '&rdquo;': '”',
  };
  return str.replace(/&[a-zA-Z]+;|&#\d+;|&#x[0-9a-fA-F]+;/g, (m) => {
    if (named[m]) return named[m];
    if (m.startsWith('&#x') || m.startsWith('&#X')) {
      const code = parseInt(m.slice(3, -1), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    if (m.startsWith('&#')) {
      const code = parseInt(m.slice(2, -1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return m;
  });
}

function cleanBloggerHtmlToMarkdown(html) {
  if (!html) return '';
  let text = html;

  // Strip HTML comments (including MS Word conditional metadata comments)
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<(script|style|noscript|xml|o:p)[^>]*>[\s\S]*?<\/\1>/gi, '');

  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n\n');
  text = text.replace(/<(p|div|li|h[1-6]|blockquote|tr)[^>]*>/gi, '\n');
  text = text.replace(/<[^>]+>/g, '');
  text = decodeHtmlEntities(text);

  // Preserve Devanagari ZWJ (\u200D) and ZWNJ (\u200C)
  text = text.replace(/\u00A0/g, ' ').replace(/\uFEFF/g, '');

  const rawLines = text.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim());
  const paragraphs = [];
  let current = [];
  for (const line of rawLines) {
    if (line === '') {
      if (current.length > 0) {
        paragraphs.push(current.join('\n'));
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    paragraphs.push(current.join('\n'));
  }
  return paragraphs.join('\n\n').trim();
}

function escapeYamlString(str) {
  return JSON.stringify((str ?? '').replace(/\r?\n/g, ' ').trim());
}

function extractPostId(entry) {
  const rawId = entry?.id?.$t || '';
  const match = rawId.match(/post-(\d+)/);
  if (match) return match[1];
  const digits = rawId.replace(/\D+/g, '');
  return digits.slice(-12) || String(Date.now());
}

function makeSlug(pubDateIso, postId, usedSlugs) {
  const datePart = (pubDateIso || '').slice(0, 10) || '1970-01-01';
  const shortId = postId.slice(-8);
  let slug = `${datePart}-${shortId}`;
  let counter = 2;
  while (usedSlugs.has(slug)) {
    slug = `${datePart}-${shortId}-${counter}`;
    counter++;
  }
  usedSlugs.add(slug);
  return slug;
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; BlogspotDailySync/1.0)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return await res.json();
}

async function main() {
  await fs.mkdir(CONTENT_DIR, { recursive: true });

  let startIndex = 1;
  const maxResults = 500;
  const allEntries = [];
  let totalResults = 0;

  while (true) {
    const feedUrl = `${FEED_BASE}&start-index=${startIndex}`;
    console.log(`Fetching feed: ${feedUrl}`);
    const data = await fetchJson(feedUrl);
    const feed = data.feed;
    if (!totalResults) {
      totalResults = parseInt(feed.openSearch$totalResults?.$t || '0', 10);
    }
    const entries = feed.entry || [];
    allEntries.push(...entries);
    if (entries.length < maxResults || allEntries.length >= totalResults) {
      break;
    }
    startIndex += entries.length;
  }

  console.log(`Fetched ${allEntries.length} post(s) from Blogspot feed.`);

  const usedSlugs = new Set();
  let created = 0;
  let updated = 0;
  let unchanged = 0;

  for (const entry of allEntries) {
    const postId = extractPostId(entry);
    const rawTitle = decodeHtmlEntities(entry.title?.$t || '').trim();
    const pubDate = entry.published?.$t || entry.updated?.$t || new Date().toISOString();
    const rawHtml = entry.content?.$t || entry.summary?.$t || '';
    let body = cleanBloggerHtmlToMarkdown(rawHtml);

    let title = rawTitle;
    if (!title && body) {
      const blocks = body.split('\n\n');
      const firstLine = blocks[0].split('\n')[0].trim();
      if (firstLine && firstLine.length <= 120) {
        title = firstLine.replace(/\s*#+\s*$/, '').trim();
        const restOfFirstBlock = blocks[0].split('\n').slice(1).join('\n').trim();
        let remainingBlocks = restOfFirstBlock
          ? [restOfFirstBlock, ...blocks.slice(1)]
          : blocks.slice(1);

        // Merge split part-number continuations like "मन-२" or "- २" into the title
        if (remainingBlocks.length > 0) {
          const nextLine = remainingBlocks[0].split('\n')[0].trim();
          const isPartContinuation =
            nextLine.length > 0 &&
            nextLine.length <= 20 &&
            !nextLine.startsWith('(') &&
            /^(?:-\s*[०-९0-9]+|.+-\s*[०-९0-9]+)$/.test(nextLine);
          if (isPartContinuation) {
            title = `${title} ${nextLine}`.replace(/\s+/g, ' ').trim();
            const restOfNext = remainingBlocks[0].split('\n').slice(1).join('\n').trim();
            remainingBlocks = restOfNext
              ? [restOfNext, ...remainingBlocks.slice(1)]
              : remainingBlocks.slice(1);
          }
        }

        // Merge standalone parenthetical genre line like "(कथा)", "(नियात्रा)", "(विचार)", "(अनुभूति)"
        if (remainingBlocks.length > 0) {
          const genreLine = remainingBlocks[0].split('\n')[0].trim();
          if (/^\([^()]{1,28}\)$/.test(genreLine)) {
            title = `${title} ${genreLine}`.replace(/\s+/g, ' ').trim();
            const restOfGenre = remainingBlocks[0].split('\n').slice(1).join('\n').trim();
            remainingBlocks = restOfGenre
              ? [restOfGenre, ...remainingBlocks.slice(1)]
              : remainingBlocks.slice(1);
          }
        }

        body = remainingBlocks.join('\n\n').trim();
      }
    }
    if (!title) title = 'शीर्षकविहीन';

    const slug = makeSlug(pubDate, postId, usedSlugs);
    const markdown = [
      '---',
      `title: ${escapeYamlString(title)}`,
      `pubDate: ${escapeYamlString(pubDate)}`,
      `sourceId: ${escapeYamlString(postId)}`,
      '---',
      '',
      body,
      '',
    ].join('\n');

    const outPath = path.join(CONTENT_DIR, `${slug}.md`);
    let existing = null;
    try {
      existing = await fs.readFile(outPath, 'utf8');
    } catch {
      existing = null;
    }

    if (existing === markdown) {
      unchanged++;
      continue;
    }

    await fs.writeFile(outPath, markdown, 'utf8');
    if (existing === null) {
      console.log(`Created: ${slug}.md — ${title}`);
      created++;
    } else {
      console.log(`Updated: ${slug}.md — ${title}`);
      updated++;
    }
  }

  console.log(
    `Blogspot sync complete. Created: ${created}, Updated: ${updated}, Unchanged: ${unchanged}.`
  );
}

main().catch((err) => {
  console.error('Blogspot sync failed:', err);
  process.exit(1);
});
