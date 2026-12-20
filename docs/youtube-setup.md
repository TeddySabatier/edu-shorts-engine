# YouTube setup (one time, ~15 minutes)

`shorts upload` and `shorts publish` talk to the YouTube Data API v3 with **your** Google account.
For that you create a small Google Cloud project that only you use. It is free.

You will end up with two files in your content repo, both inside `.secrets/` (never committed):

| File | What it is | Config key |
|---|---|---|
| `.secrets/client_secret.json` | identifies "your app" to Google | `youtube.clientSecret` |
| `.secrets/youtube-token.json` | your sign-in (refresh token), written by `shorts youtube auth` | `youtube.token` |

Check that `.secrets/` is in your content repo's `.gitignore` (the demo's is). `shorts youtube auth` also drops a `.gitignore` inside `.secrets/`.

---

## 1. Create a Google Cloud project

1. Open <https://console.cloud.google.com/> and sign in with the Google account that owns (or manages) your YouTube channel.
2. Top bar → project picker (left of the search box) → **New project**.
3. Project name: e.g. `shorts-uploader`. Organization: *No organization* is fine. → **Create**.
4. Make sure the new project is selected in the project picker.

## 2. Enable the YouTube Data API v3

1. Left menu ☰ → **APIs & Services** → **Library**.
2. Search `YouTube Data API v3` → open it → **Enable**.

## 3. OAuth consent screen ("Google Auth Platform")

Google renamed these pages in 2025; the old names are in brackets.

1. ☰ → **APIs & Services** → **OAuth consent screen**. If you see *Google Auth Platform not configured yet*, click **Get started**.
2. **App information**: App name `shorts-uploader`, User support email = your address → **Next**.
3. **Audience**: choose **External** → **Next**.
4. **Contact information**: your address → **Next** → tick the user data policy → **Continue** → **Create**.
5. **Audience** page (left menu) → **Test users** → **+ Add users** → add your own Google address → **Save**.
   (Needed while the app is in *Testing*; harmless afterwards.)
6. **Data access** [Scopes] → **Add or remove scopes** → filter `youtube` and tick:
   - `.../auth/youtube.upload`
   - `.../auth/youtube.force-ssl`
   → **Update** → **Save**.
   (Optional: the engine asks for these scopes anyway; listing them here just makes the consent screen honest.)

### 3b. Publish the app: "In production" (important)

While the app's *Publishing status* is **Testing**, Google expires your sign-in **every 7 days**, and every upload/publish then fails with:

> token expired — likely your OAuth app is in Testing mode (7-day tokens) …

To avoid it:

1. ☰ → **APIs & Services** → **OAuth consent screen** → **Audience**.
2. *Publishing status: Testing* → **Publish app** → **Confirm**. Status becomes **In production**.
3. You do **not** need to submit for verification. Because only you use the app, it stays "unverified": when you sign in,
   Google shows **"Google hasn't verified this app"**. Click **Advanced** → **Go to shorts-uploader (unsafe)** → continue.
   This warning is about your own app; it is expected. (Unverified apps are limited to 100 users, which is fine.)

If you published *after* you first signed in, sign in again once: `shorts youtube auth`.

## 4. Create the OAuth client ("Desktop app")

1. ☰ → **APIs & Services** → **Credentials** (or **Google Auth Platform → Clients**).
2. **+ Create credentials** → **OAuth client ID** (or **+ Create client**).
3. Application type: **Desktop app**. Name: `shorts cli` → **Create**.
4. In the dialog, click **Download JSON** (the client secret may only be shown once; you can always create a new client).
5. Save it as `<your content repo>/.secrets/client_secret.json`
   (create the `.secrets` folder if needed). The file starts with `{"installed":{"client_id":...`.

"Desktop app" clients accept the local redirect `http://127.0.0.1:<random port>` that the CLI uses; no redirect URI to configure.

## 5. Sign in

From your content repo:

```
shorts youtube auth
```

1. Your browser opens on Google's sign-in (if not, copy the printed URL).
2. Pick the account of your channel. If your channel is a **brand account**, Google asks which channel/brand to use: choose the channel.
3. Click through the "unverified app" warning (Advanced → Go to …).
4. Tick **all** permission boxes → **Continue**.
5. The tab says *Signed in*; the terminal prints your channel name.

Check any time with `shorts youtube whoami`.

## 6. First upload: test the "private lock" once

Google may restrict API projects that have not passed its **API audit** (a compliance review for apps used by the public):
videos uploaded by such projects can be **locked to private**, whatever privacy the upload asks for.
It depends on the project and changes over time, so test it once:

1. `shorts upload <episode> --dry-run` — check the title/description/tags.
2. `shorts upload <episode>` — uploads **unlisted**, adds captions.
3. `shorts youtube check <episode>` — shows the privacy YouTube actually applied.
   - **unlisted** as expected → all good; `shorts publish` will be able to make videos public.
   - **private** (and the video shows a lock/"Private (locked)" in Studio) → your project is under the restriction.
     Fallback: after `shorts approve <episode> final`, set visibility to **Public** yourself in Studio
     (Content → the video → Visibility). `shorts publish` tells you when YouTube refused the change; it still posts the comment.
     To lift the restriction, Google's audit form is at <https://support.google.com/youtube/contact/yt_api_form> (optional; not needed for a personal channel workflow).

## Quota

Every project gets **10,000 units per day** (resets at midnight Pacific time). Rough costs:

| Call | Units |
|---|---|
| upload a video (`videos.insert`) | ~1,600 (the expensive one) |
| upload captions (`captions.insert`) | 400 |
| make public (`videos.update`) / comment / playlist add / create playlist | 50 each |
| list / check calls | 1 each |

So one upload + publish is about 2,200 units: around **4 episodes a day**. If you hit `quotaExceeded`, wait until the reset;
do not create extra projects to get around it (against YouTube's API terms). Quota usage: ☰ → **APIs & Services** → **Enabled APIs** → YouTube Data API v3 → **Quotas**.

## What stays manual (the API cannot do it)

`shorts publish` prints these with direct links after each publish:

- **Pin the comment** with the sources: on the video (or Studio → Comments) → ⋮ on your comment → **Pin**.
- **Related video** (the link shown under a Short): Studio → the video → **Details** → *Related video* → choose the previous/next episode.
- Optionally check **Subtitles** shows the "English" track as published.

## Troubleshooting

| Message | Fix |
|---|---|
| `No OAuth client file at …` | Step 4: save the JSON at the path shown (or change `youtube.clientSecret` in `shorts.config.yaml`). |
| `token expired — likely your OAuth app is in Testing mode …` | Step 3b, then `shorts youtube auth`. Also happens if you revoked access at <https://myaccount.google.com/permissions> or changed your password. |
| `Google rejected the OAuth client …` | The client was deleted/reset in Cloud Console: download a new Desktop client JSON. |
| `access_denied` / *Error 403: access_denied* in the browser | App in Testing and your address is not a test user (step 3.5), or you cancelled. |
| `youtubeSignupRequired` / no channel | The account has no YouTube channel: create one at youtube.com, then sign in again. |
| `quotaExceeded` | See Quota. |
| Certificate / `fetch failed` errors on a corporate network | TLS inspection: set `NODE_EXTRA_CA_CERTS` to your proxy's root certificate (.pem) before running the command. |
