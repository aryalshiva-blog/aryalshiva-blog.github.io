# Setup Guide — Bodhini Writings Collection (`aryalshiva-blog.github.io`)

This repository hosts the migrated Nepali Unicode blog on **GitHub Pages** and includes a secure, read-only **Google Drive → GitHub Actions** publishing pipeline so new stories can be published automatically just by dropping a Google Doc into a private Drive folder.

---

## 1. Enable GitHub Pages

1. Open your repository on GitHub:
   `https://github.com/aryalshiva-blog/aryalshiva-blog.github.io`
2. Go to **Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Wait ~1 minute for the **Deploy to GitHub Pages** workflow to finish, then visit:
   `https://aryalshiva-blog.github.io`

---

## 2. Create a Read-Only Google Cloud Service Account

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g., `aryalshiva-blog-sync`).
2. Enable the **Google Drive API**:
   - Navigate to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.
3. Create a Service Account:
   - Navigate to **IAM & Admin → Service Accounts → Create Service Account**.
   - Name it (e.g., `blog-drive-reader`), click **Create and Continue**, skip optional IAM roles, and click **Done**.
4. Generate the JSON key:
   - Click the newly created Service Account → **Keys** tab → **Add Key → Create new key → JSON**.
   - Save the downloaded `.json` key file securely (do **not** commit it to Git).
   - Copy the Service Account's **`client_email`** address (looks like `blog-drive-reader@<project-id>.iam.gserviceaccount.com`).

---

## 3. Share Your Private Google Drive Folder (Viewer / Read-Only)

1. In [Google Drive](https://drive.google.com/), create a private folder for blog stories (e.g., `Blog Stories`).
2. Right-click the folder → **Share** → paste the Service Account's `client_email`.
3. Set the role strictly to **Viewer** (Read-Only) and uncheck "Notify people" → click **Share**.
4. Open the folder and copy its **Folder ID** from the browser URL:
   `https://drive.google.com/drive/folders/<THIS_IS_YOUR_FOLDER_ID>`

> **Security note:** The sync script (`scripts/sync-drive.mjs`) requests only the `https://www.googleapis.com/auth/drive.readonly` OAuth scope and can only read Google Docs inside this single shared folder. It cannot edit, delete, or see anything else in your Google Drive.

---

## 4. Add GitHub Repository Secrets

1. In your GitHub repo, go to **Settings → Secrets and variables → Actions**.
2. Click **New repository secret** and add these two secrets:
   - **`GDRIVE_SERVICE_ACCOUNT_JSON`**: Paste the **entire contents** of the downloaded Service Account `.json` key file.
   - **`GDRIVE_FOLDER_ID`**: Paste the Google Drive Folder ID from Step 3.

---

## 5. How Weekly Publishing Works

1. Create a **Google Doc** inside your shared Drive folder.
   - The **Google Doc filename** becomes the published story's **title** (Nepali Unicode fully supported).
   - Write your story in Nepali Unicode (or English) as normal paragraphs.
2. Every **6 hours** (`cron: '0 */6 * * *'`), GitHub Actions automatically:
   - Reads new or edited Google Docs from your folder.
   - Converts them to clean UTF-8 Markdown in `src/content/blog/`.
   - Commits the changes and triggers a GitHub Pages rebuild.
3. Want to publish immediately instead of waiting up to 6 hours?
   - Go to **Actions → Sync Google Drive Stories & Publish → Run workflow**.

> **Safe & Idempotent:** Existing Blogspot-migrated posts are never touched or deleted. Editing an existing Google Doc updates that same post in place without changing its URL or original publish date.

---

## 6. Redirecting Blogspot (Desktop + Mobile `/?m=1`)

To redirect both desktop (`https://aryalshiva.blogspot.com/`) and mobile (`https://aryalshiva.blogspot.com/?m=1`) visitors to `https://aryalshiva-blog.github.io/`:

1. In [Blogger](https://www.blogger.com) → **Theme** → dropdown next to **Customize** → **Edit HTML**.
2. Paste directly after `<head>` and click **Save**:
   ```html
   <link rel='canonical' href='https://aryalshiva-blog.github.io/'/>
   <meta content='0; url=https://aryalshiva-blog.github.io/' http-equiv='refresh'/>
   <script type='text/javascript'>
     window.location.replace('https://aryalshiva-blog.github.io/');
   </script>
   ```
3. **Important for mobile (`/?m=1`):** Blogger's default Mobile theme ignores **Edit HTML** changes. In Blogger → **Theme** → dropdown next to **Customize** → **Mobile Settings** → select **Desktop** → **Save**. Now both desktop and `/?m=1` mobile traffic redirect cleanly.
