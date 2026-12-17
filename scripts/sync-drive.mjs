#!/usr/bin/env node
/**
 * Read-only Google Drive -> Astro Markdown Sync Script
 *
 * Security:
 * - Authenticates via Google Cloud Service Account JSON (env: GDRIVE_SERVICE_ACCOUNT_JSON)
 * - Strictly scoped to: https://www.googleapis.com/auth/drive.readonly
 * - Reads ONLY from the single folder specified by env: GDRIVE_FOLDER_ID
 *
 * Idempotency:
 * - Tracked via src/content/.drive-sync-manifest.json
 * - New Docs create new posts
 * - Edited Docs update existing posts in place (preserving slug and pubDate)
 * - Migrated Blogspot posts are NEVER modified or deleted
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONTENT_DIR = path.join(ROOT, 'src', 'content', 'blog');
const MANIFEST_PATH = path.join(ROOT, 'src', 'content', '.drive-sync-manifest.json');

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: DRIVE_SCOPE,
      aud: serviceAccount.token_uri || TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })
  );

  const unsignedJwt = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(serviceAccount.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const res = await fetch(serviceAccount.token_uri || TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to obtain Google OAuth2 token (${res.status}): ${errText}`);
  }

  const data = await res.json();
  if (!data.access_token) {
    throw new Error('OAuth2 response did not contain access_token');
  }
  return data.access_token;
}

async function listDocsInFolder(accessToken, folderId) {
  const docs = [];
  let pageToken = null;
  const query = `'${folderId.replace(/'/g, "\\'")}' in parents and mimeType = 'application/vnd.google-apps.document' and trashed = false`;

  do {
    const params = new URLSearchParams({
      q: query,
      fields: 'nextPageToken, files(id, name, createdTime, modifiedTime)',
      orderBy: 'createdTime asc',
      pageSize: '100',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`${DRIVE_API}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Drive list failed (${res.status}): ${errText}`);
    }

    const data = await res.json();
    if (Array.isArray(data.files)) {
      docs.push(...data.files);
    }
    pageToken = data.nextPageToken || null;
  } while (pageToken);

  return docs;
}

async function exportDocAsPlainText(accessToken, fileId) {
  const params = new URLSearchParams({ mimeType: 'text/plain' });
  const res = await fetch(
    `${DRIVE_API}/${encodeURIComponent(fileId)}/export?${params.toString()}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Drive export failed for ${fileId} (${res.status}): ${errText}`);
  }

  return await res.text();
}

/**
 * Normalize exported plain text while strictly preserving UTF-8 Nepali Unicode
 * (including Devanagari ZWJ \u200D and ZWNJ \u200C).
 */
function normalizeDocText(rawText) {
  if (!rawText) return '';
  let text = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00A0/g, ' ');

  const lines = text.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());

  const paragraphs = [];
  let current = [];
  for (const line of lines) {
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

function makeDriveSlug(createdTime, fileId) {
  const datePart = (createdTime || new Date().toISOString()).slice(0, 10);
  const hash = crypto.createHash('sha256').update(fileId).digest('hex').slice(0, 8);
  return `${datePart}-gd-${hash}`;
}

async function loadManifest() {
  try {
    const raw = await fs.readFile(MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { files: {} };
  } catch {
    return { files: {} };
  }
}

async function saveManifest(manifest) {
  await fs.mkdir(path.dirname(MANIFEST_PATH), { recursive: true });
  await fs.writeFile(
    MANIFEST_PATH,
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );
}

async function main() {
  const saJsonRaw = process.env.GDRIVE_SERVICE_ACCOUNT_JSON;
  const folderId = (process.env.GDRIVE_FOLDER_ID || '').trim();

  if (!saJsonRaw || !folderId) {
    console.error(
      'Missing required environment variables: GDRIVE_SERVICE_ACCOUNT_JSON and/or GDRIVE_FOLDER_ID.'
    );
    process.exit(1);
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(saJsonRaw);
  } catch (err) {
    console.error('GDRIVE_SERVICE_ACCOUNT_JSON is not valid JSON:', err.message);
    process.exit(1);
  }

  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    console.error('Service Account JSON must contain client_email and private_key.');
    process.exit(1);
  }

  await fs.mkdir(CONTENT_DIR, { recursive: true });
  const manifest = await loadManifest();
  if (!manifest.files) manifest.files = {};

  console.log('Authenticating with Google Drive (read-only)...');
  const accessToken = await getAccessToken(serviceAccount);

  console.log(`Listing Google Docs in folder: ${folderId}`);
  const docs = await listDocsInFolder(accessToken, folderId);
  console.log(`Found ${docs.length} Google Doc(s).`);

  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const doc of docs) {
    const existing = manifest.files[doc.id];
    const title = (doc.name || 'शीर्षकविहीन').trim();

    if (
      existing &&
      existing.modifiedTime === doc.modifiedTime &&
      existing.title === title
    ) {
      skipped++;
      continue;
    }

    const slug = existing?.slug || makeDriveSlug(doc.createdTime, doc.id);
    const pubDate = existing?.pubDate || doc.createdTime || new Date().toISOString();

    console.log(`${existing ? 'Updating' : 'Creating'} post for "${title}" -> ${slug}.md`);
    const rawText = await exportDocAsPlainText(accessToken, doc.id);
    const body = normalizeDocText(rawText);

    const markdown = [
      '---',
      `title: ${escapeYamlString(title)}`,
      `pubDate: ${escapeYamlString(pubDate)}`,
      `driveId: ${escapeYamlString(doc.id)}`,
      '---',
      '',
      body,
      '',
    ].join('\n');

    await fs.writeFile(path.join(CONTENT_DIR, `${slug}.md`), markdown, 'utf8');

    manifest.files[doc.id] = {
      slug,
      title,
      pubDate,
      modifiedTime: doc.modifiedTime,
      lastSyncedAt: new Date().toISOString(),
    };

    if (existing) updated++;
    else created++;
  }

  if (created > 0 || updated > 0) {
    manifest.lastRunAt = new Date().toISOString();
    await saveManifest(manifest);
  }

  console.log(
    `Drive sync complete. Created: ${created}, Updated: ${updated}, Unchanged: ${skipped}.`
  );
}

main().catch((err) => {
  console.error('Google Drive sync failed:', err);
  process.exit(1);
});
