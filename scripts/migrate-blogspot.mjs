#!/usr/bin/env node
/**
 * Migrate all posts, metadata, and header image from https://aryalshiva.blogspot.com
 * Preserves UTF-8 Nepali Unicode (Devanagari) and generates clean Markdown files.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BLOG_URL = 'https://aryalshiva.blogspot.com';
const FEED_BASE = `${BLOG_URL}/feeds/posts/default?alt=json&max-results=500`;

const CONTENT_DIR = path.join(ROOT, 'src', 'content', 'blog');
const PUBLIC_IMG_DIR = path.join(ROOT, 'public', 'images');
const DATA_DIR = path.join(ROOT, 'src', 'data');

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
  let out = str.replace(/&[a-zA-Z]+;|&#\d+;|&#x[0-9a-fA-F]+;/g, (m) => {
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
  return out;
}

/**
 * Clean Blogger HTML into clean UTF-8 Markdown paragraphs.
 * Posts are plain-text Nepali Unicode stories with messy div/span/br/style markup.
 */
function cleanBloggerHtmlToMarkdown(html) {
  if (!html) return '';
  let text = html;

  // Remove HTML comments (including MS Word <!--[if gte mso 9]>...<![endif]--> metadata)
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  // Remove script/style/noscript/xml blocks completely
  text = text.replace(/<(script|style|noscript|xml|o:p)[^>]*>[\s\S]*?<\/\1>/gi, '');

  // Normalize line endings
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Convert block boundaries and <br> tags into newlines
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n\n');
  text = text.replace(/<(p|div|li|h[1-6]|blockquote|tr)[^>]*>/gi, '\n');

  // Strip all remaining HTML tags (<span>, <font>, <a>, <img>, etc.)
  text = text.replace(/<[^>]+>/g, '');

  // Decode HTML entities
  text = decodeHtmlEntities(text);

  // Replace non-breaking spaces and zero-width junk (preserve ZWJ/ZWNJ for Devanagari!)
  // Note: \u200C (ZWNJ) and \u200D (ZWJ) are critical in Devanagari; do NOT strip them!
  text = text.replace(/\u00A0/g, ' ');
  text = text.replace(/\uFEFF/g, '');

  // Normalize whitespace on each line
  const rawLines = text.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim());

  // Collapse multiple blank lines into clean paragraph breaks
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
  const s = (str ?? '').replace(/\r?\n/g, ' ').trim();
  return JSON.stringify(s);
}

function extractPostId(entry) {
  const rawId = entry?.id?.$t || '';
  const match = rawId.match(/post-(\d+)/);
  if (match) return match[1];
  // Fallback: hash or numeric extraction
  const digits = rawId.replace(/\D+/g, '');
  return digits.slice(-12) || String(Date.now());
}

function makeSlug(pubDateIso, postId, usedSlugs) {
  const datePart = (pubDateIso || '').slice(0, 10) || '1970-01-01';
  let shortId = postId.slice(-8);
  let slug = `${datePart}-${shortId}`;
  let counter = 2;
  while (usedSlugs.has(slug)) {
    slug = `${datePart}-${shortId}-${counter}`;
    counter++;
  }
  usedSlugs.add(slug);
  return slug;
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; BlogspotMigrator/1.0)',
      'Accept-Charset': 'utf-8',
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return await res.text();
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; BlogspotMigrator/1.0)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return await res.json();
}

function extractHeaderImageUrl(html) {
  // Look for Blogger header image patterns:
  // 1) id="Header1_headerimg"
  const headerImgMatch = html.match(/<img[^>]*id=["']Header1_headerimg["'][^>]*src=["']([^"']+)["']/i)
    || html.match(/<img[^>]*src=["']([^"']+)["'][^>]*id=["']Header1_headerimg["']/i);
  if (headerImgMatch) return decodeHtmlEntities(headerImgMatch[1]);

  // 2) header-inner or header-wrapper img
  const headerSection = html.match(/<div[^>]*class=["'][^"']*header-inner[^"']*["'][^>]*>[\s\S]*?<\/div>/i)
    || html.match(/<header[\s\S]*?<\/header>/i);
  if (headerSection) {
    const imgInHeader = headerSection[0].match(/<img[^>]*src=["']([^"']+)["']/i);
    if (imgInHeader) return decodeHtmlEntities(imgInHeader[1]);
    const bgInHeader = headerSection[0].match(/url\(['"]?(https?:\/\/[^'")]+)['"]?\)/i);
    if (bgInHeader) return decodeHtmlEntities(bgInHeader[1]);
  }

  // 3) CSS background-image in style for .header-outer or .Header
  const cssBgMatch = html.match(/(?:\.header-outer|#header-inner|\.Header)[^{]*\{[^}]*url\(['"]?(https?:\/\/[^'")]+)['"]?\)/i);
  if (cssBgMatch) return decodeHtmlEntities(cssBgMatch[1]);

  // 4) Blogger profile / author photo (Profile1)
  const profileImg = html.match(/<img[^>]*class=["'][^"']*profile-img[^"']*["'][^>]*src=["']([^"']+)["']/i)
    || html.match(/<img[^>]*src=["']([^"']+)["'][^>]*class=["'][^"']*profile-img[^"']*["']/i);
  if (profileImg) return decodeHtmlEntities(profileImg[1]);

  // 5) og:image meta tag
  const ogImg = html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
  if (ogImg) return decodeHtmlEntities(ogImg[1]);

  // 6) Any blogger.googleusercontent.com / bp.blogspot.com image
  const bpImg = html.match(/https?:\/\/(?:[0-9]\.bp\.blogspot\.com|blogger\.googleusercontent\.com)\/[^"'\s)]+/i);
  if (bpImg) return decodeHtmlEntities(bpImg[0]);

  return null;
}

function upgradeBloggerImageUrl(url) {
  if (!url) return url;
  // Upgrade small thumbnails like /s72-c/ or /s113/ or =s72-c to high-res =s1600 or /s1600/
  let upgraded = url.replace(/\/s\d+(-c)?\//, '/s1600/');
  upgraded = upgraded.replace(/=s\d+(-c)?$/, '=s1600');
  if (upgraded.startsWith('//')) upgraded = 'https:' + upgraded;
  return upgraded;
}

async function downloadImage(url, destDir) {
  const highResUrl = upgradeBloggerImageUrl(url);
  let res = await fetch(highResUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BlogspotMigrator/1.0)' },
  });
  if (!res.ok) {
    // Fallback to original URL
    res = await fetch(url.startsWith('//') ? 'https:' + url : url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BlogspotMigrator/1.0)' },
    });
  }
  if (!res.ok) {
    throw new Error(`Failed to download header image (${res.status}): ${url}`);
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let ext = '.jpg';
  if (contentType.includes('png')) ext = '.png';
  else if (contentType.includes('webp')) ext = '.webp';
  else if (contentType.includes('gif')) ext = '.gif';

  const filename = `header${ext}`;
  const fullPath = path.join(destDir, filename);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(fullPath, buf);
  return { filename, fullPath, bytes: buf.length, sourceUrl: res.url };
}

async function main() {
  await fs.mkdir(CONTENT_DIR, { recursive: true });
  await fs.mkdir(PUBLIC_IMG_DIR, { recursive: true });
  await fs.mkdir(DATA_DIR, { recursive: true });

  console.log(`Fetching homepage: ${BLOG_URL}`);
  const homepageHtml = await fetchText(BLOG_URL);

  // Extract header image
  const headerImgUrl = extractHeaderImageUrl(homepageHtml);
  let headerImageInfo = null;
  if (headerImgUrl) {
    console.log(`Found header/author image URL: ${headerImgUrl}`);
    headerImageInfo = await downloadImage(headerImgUrl, PUBLIC_IMG_DIR);
    console.log(`Saved header image to public/images/${headerImageInfo.filename} (${headerImageInfo.bytes} bytes)`);
  } else {
    console.warn('Warning: No header image found on homepage HTML.');
  }

  // Paginate Atom JSON feed
  let startIndex = 1;
  const maxResults = 500;
  let allEntries = [];
  let feedMeta = null;

  while (true) {
    const feedUrl = `${FEED_BASE}&start-index=${startIndex}`;
    console.log(`Fetching feed: ${feedUrl}`);
    const data = await fetchJson(feedUrl);
    const feed = data.feed;
    if (!feedMeta) {
      feedMeta = {
        title: feed.title?.$t?.trim() || '',
        subtitle: feed.subtitle?.$t?.trim() || '',
        author: feed.author?.[0]?.name?.$t?.trim() || '',
        totalResults: parseInt(feed.openSearch$totalResults?.$t || '0', 10),
        updated: feed.updated?.$t || '',
      };
    }
    const entries = feed.entry || [];
    allEntries.push(...entries);
    console.log(`  Retrieved ${entries.length} posts (cumulative: ${allEntries.length}/${feedMeta.totalResults})`);
    if (entries.length < maxResults || allEntries.length >= feedMeta.totalResults) {
      break;
    }
    startIndex += entries.length;
  }

  // Also check HTML meta description / title as fallback for subtitle
  if (!feedMeta.subtitle) {
    const descMatch = homepageHtml.match(/<p[^>]*class=["'][^"']*description[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)
      || homepageHtml.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
    if (descMatch) {
      feedMeta.subtitle = decodeHtmlEntities(descMatch[1].replace(/<[^>]+>/g, '')).trim();
    }
  }

  // Save site metadata
  const siteMeta = {
    title: feedMeta.title || 'शिव अर्याल',
    subtitle: feedMeta.subtitle || '',
    author: feedMeta.author || feedMeta.title || 'Shiva Aryal',
    sourceUrl: BLOG_URL,
    headerImage: headerImageInfo ? `/images/${headerImageInfo.filename}` : null,
    migratedAt: new Date().toISOString(),
    totalMigratedPosts: allEntries.length,
  };
  await fs.writeFile(
    path.join(DATA_DIR, 'site-meta.json'),
    JSON.stringify(siteMeta, null, 2) + '\n',
    'utf8'
  );

  // Write each post to src/content/blog/<slug>.md
  const usedSlugs = new Set();
  const migrated = [];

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
        // Remove the title line from the body so it is not duplicated
        const restOfFirstBlock = blocks[0].split('\n').slice(1).join('\n').trim();
        const remainingBlocks = restOfFirstBlock
          ? [restOfFirstBlock, ...blocks.slice(1)]
          : blocks.slice(1);
        body = remainingBlocks.join('\n\n').trim();
      }
    }
    if (!title) title = 'शीर्षकविहीन';

    const slug = makeSlug(pubDate, postId, usedSlugs);

    const frontmatter = [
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
    await fs.writeFile(outPath, frontmatter, 'utf8');
    migrated.push({ slug, title, pubDate, chars: body.length });
  }

  // Sort by date for summary
  migrated.sort((a, b) => a.pubDate.localeCompare(b.pubDate));

  console.log('\n================ MIGRATION SUMMARY ================');
  console.log(`Blog Title:    ${siteMeta.title}`);
  console.log(`Subtitle:      ${siteMeta.subtitle || '(none)'}`);
  console.log(`Author:        ${siteMeta.author}`);
  console.log(`Header Image:  ${siteMeta.headerImage || '(none)'}`);
  console.log(`Total Posts:   ${migrated.length}`);
  if (migrated.length > 0) {
    console.log(`Oldest Post:   ${migrated[0].pubDate.slice(0, 10)} — ${migrated[0].title}`);
    console.log(`Newest Post:   ${migrated[migrated.length - 1].pubDate.slice(0, 10)} — ${migrated[migrated.length - 1].title}`);
  }
  console.log('===================================================\n');
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
