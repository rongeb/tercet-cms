<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/assets/tercet-dark.svg">
    <img src="public/assets/tercet-light.svg" alt="Tercet CMS" width="380">
  </picture>
</h1>

**Write it. Review it. Publish it.**

A block-based CMS (page > section > content) built with Fastify 5, TypeScript, LiquidJS and PostgreSQL. The back office is a Vue 3 application styled with Bootstrap 5.

- Drafts, preview, publication and version history
- Client portals with client accounts and file exchange
- Comments, contact forms, galleries, maps, full-text search
- SEO and GEO audit (GEO: being understood and quoted by AI answer engines), with optional AI suggestions
- Read-only JSON API
- Back office in English or French, usable on a phone

> [!WARNING]
> Version 0.2.0 is an early release. The automated tests pass, but these have not been tried yet: signing in with real Google and Microsoft accounts, sending real e-mails, Linux and macOS, Firefox and Safari.

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [How a page is built](#how-a-page-is-built)
- [Drafts and publication](#drafts-and-publication)
- [Roles](#roles)
- [Database](#database)
- [Deployment](#deployment)
- [Google or Microsoft sign-in](#google-or-microsoft-sign-in-optional)
- [E-mails](#e-mails-optional)
- [SEO and GEO](#seo-and-geo)
- [JSON API](#json-api)
- [Languages](#languages)
- [Uploaded files](#uploaded-files)
- [Page cache and compression](#page-cache-and-compression)
- [Creating a page template](#creating-a-page-template)
- [Tests](#tests)
- [Security](#security)
- [License](#license)

## Requirements

### Required

| | Local | Production |
|---|---|---|
| Node.js | 24.16 or later | 24.16 or later |
| PostgreSQL | nothing to install: `npm run dev:db` provides one | a server with a UTF-8 database; tested with versions 18 and 19, no extension needed |
| HTTPS | no | yes: a domain name, a certificate and a reverse proxy ([details](#deployment)) |
| Disk | `storage` folder, created automatically | `STORAGE_DIR`: a folder kept between restarts, writable by the application |
| Settings | `DATABASE_URL`, `PUBLIC_URL`, `SESSION_SECRET` | the same, plus `TRUST_PROXY` |

Every setting is described in [`.env.example`](.env.example). Redis is not needed with a single server.

On Windows, Node.js 24.15 can stop at random, without a message (exit code 3221226505), when it opens a network connection. Version 24.16 fixes this.

The project is developed and tested on Windows 11. Its dependencies support Linux and macOS, but it has not been tried there. The interface tests run in Chromium. Recent versions of Firefox and Safari should work but have not been tried either.

### Optional

| Feature | What it needs | Without it |
|---|---|---|
| [E-mails](#e-mails-optional) | an SMTP server and an authorised sender address | no notifications, and clients who forget their password receive no reset link |
| [Google or Microsoft sign-in](#google-or-microsoft-sign-in-optional) | an application registered with the provider: client ID and secret | password sign-in only |
| [AI suggestions](#ai-suggestions-optional) | an Anthropic API key, billed by usage | the SEO and GEO audit works, without suggested texts |

### Outgoing network access

Open these in the server's firewall, depending on the features you enable:

| Destination | Used for |
|---|---|
| PostgreSQL (usually port 5432) | always |
| SMTP server (port 465 or 587) | e-mails |
| `accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com` (443) | Google sign-in |
| `login.microsoftonline.com` (443) | Microsoft sign-in |
| `api.anthropic.com` (443) | AI suggestions |
| npm registry (443) | installation only |

Map tiles are loaded from `tile.openstreetmap.org` by the visitor's browser, not by the server.

## Quick start

You only need Node.js 24.16 or later. The PostgreSQL provided by `npm run dev:db` is for development only; it listens on port 5433.

Its data is stored in the `.dev-db` folder, created the first time you run the command and ignored by Git. To start again from an empty database, stop the command, delete this folder and repeat steps 3 and 4. If you already have a PostgreSQL server, set its address in `DATABASE_URL` and skip step 3: the folder is never created.

1. Clone the repository, then run `npm install` in its folder.
2. Copy `.env.example` to `.env` and fill in `SESSION_SECRET` (the file gives the command that generates it).
3. In a first terminal, start the database and leave it running:

   ```sh
   npm run dev:db
   ```

4. In a second terminal, once only, create the tables and your administrator account:

   ```sh
   npm run db:init
   npm run admin:create -- your-username
   ```

   The temporary password is displayed only once. No default account exists.

5. Start the site:

   ```sh
   npm run dev
   ```

6. Open <http://localhost:3000> for the site and <http://localhost:3000/admin> for the back office.

`npm run dev` rebuilds the interface and restarts the server on every change. Reload the page afterwards: Vite's hot reload is not used, so that development has the same origin and the same CSP as production.

`npm run admin:create` also restores access for an administrator who has lost their password.

### Trying the demo client portal

No client account is supplied, because a publicly known password would be a security hole.

1. In **Client portals**, click **Copy link** for "Clients". The link is different on every site.
2. Open it, then choose **Create an account**.
3. In **Clients**, edit this account and tick **Approved account (can log in)**. The welcome page is displayed after login.

One of the sample comments is waiting for moderation in **Comments**.

## How a page is built

```text
Page "Our wines"  (/our-wines, "default" template)
├── Section 1 "Reds"
│   ├── Content 1  standard: text and images
│   └── Content 2  gallery: one or two images and a text
├── Section 2 "News"
│   └── Content 1  blog post ◄── visitors' comments
├── SEO record: title, description, short answer, questions
└── Enabled forms: contact, comments
```

- **Page**: an address, a title, a template and sections. Its title is also its menu label.
- **Section**: a group of contents, in one page only.
- **Content**: what the visitor reads, in one section only. It holds the text, the images or the map.

Deleting an item deletes what it contains: a page takes its sections with it, and a section its contents.

### Position: order and visibility

Pages, sections and contents each have a position. The lowest come first; a negative position hides the item and everything in it. The **Page layout** screen sets the positions of a page's sections and contents, with the mouse or the keyboard. The position of the page itself is in its form.

- **Home page**: the first published and visible public page, whatever its name. It answers at `/`.
- **Menu**: every published and visible page, in order. A page with a negative position is not in the menu and its address returns 404.

### Template: the layout

The template (the **Layout** field) is a Liquid file that receives the page, its sections and its contents, and decides how to present them.

| Template | Result |
|---|---|
| `default` | menu, title, then every section one below the other |
| `blog` | like `default`, in a narrower column |
| `index` | home page, where the position gives each section a role |

In `index`, only sections 1 to 9 are displayed, without their titles. The numbers below are positions:

| Section | Role | Contents used |
|---|---|---|
| 1 | banner above the menu, optional | all |
| 2 | menu | all: a list of links |
| 3 | carousel | all, one per slide: "Main image" field and text |
| 4 | introduction | content 1 |
| 5 | gallery | content 1: introduction; the others: image, title, and subtitle as the filter category |
| 6 | highlight | content 1 |
| 7 | contact | content 1 |
| 8 | map | content 1 |
| 9 | legal notice | content 1 |

The menu of this template is a content edited by hand: a new page does not appear in it automatically. It can link to a part of the page: `#home`, `#about`, `#gallery`, `#services`, `#contact`, `#map`.

### Content types

| Type | Specifics |
|---|---|
| Standard content | the text from the editor, images included; its title is used in the back office and in search, but is not displayed on the page |
| Gallery | title, subtitle, two images and a text |
| Blog post | author, date, themes, images and short texts; it receives the comments |
| GPS map | a list of points placed on a map |
| Link to an existing content | an editable copy of another content, with a shortcut to it |

This is how `default` and `blog` display them. The `index` template uses the text, the map points and, for the carousel and the gallery, the main image.

### Reusing a content on another page

A content belongs to one page only. To show it elsewhere, for example to announce a blog post on the home page, create a content of type **Link to an existing content**: either with the **Reuse on another page** button of the original, or by choosing this type and then the original.

- The title, text, images and other fields of the original are **copied**. Keep the copy as it is, or adapt it to the page.
- The copy is **independent**: changing the original does not change it, and vice versa.
- With `default` and `blog`, its title leads to the original (without a title, a link is added). This shortcut only appears if the visitor can see the original online.
- With `index`, which does not display this shortcut, write the link in the editor: the address of the original is shown below the **Linked content** field.

### Around the page

- **Forms** are enabled page by page. A contact message arrives in **Messages**. A comment is attached to the first visible blog post of the page and waits for moderation; without a blog post, the comment form does not appear. For each post to have its own comments, use one page per post.
- **Files**: the library is shared by the whole site. A content only stores the address of an image: deleting the file breaks its display, and the back office warns you first.
- **HTML templates** are pieces of HTML to insert from the editor. They are copied: changing the template later does not change existing contents.
- **Client portals**: a private page belongs to a client portal, which has its own menu. Only the approved clients of that portal can see it. The code, the database and the API call a portal a "space". It can also receive files or open the client's "My details" form.

## Drafts and publication

1. Create the page, then its sections, then their contents. Everything is saved in the draft.
2. Check it with **Preview**.
3. An administrator publishes the page: it goes online in one go, with its sections, its contents and its SEO record.

The public site, the client portals, public search, the API, `sitemap.xml` and `llms.txt` only read the published version. Files, comments and the site-wide SEO settings are not part of the draft: they apply immediately.

- **Publishing, unpublishing and deleting an online page** are reserved for administrators.
- **Preview**: the page and content forms open the page in another tab with the changes being typed, even if the page is already online. The server saves them in a transaction, renders the page, then rolls everything back: nothing is written. A hidden item stays hidden in the preview.
- **Versions**: this screen, opened from each page, previews the saved draft, discards unpublished changes or restores one of the last 20 published versions. Restoring only changes the draft.
- **Linked pages**: if a content has moved from one page to another, the back office asks you to publish them together.

In the database, `pages`, `sections`, `contents`, `page_metas` and `page_seo` hold the draft, the `live_…` tables the online version, and `page_versions` the history. Only the SQL function `publish_pages` copies the draft into the `live_…` tables. A column added to the draft must also be added to the matching `live_…` table and to this function; a test checks it.

## Roles

| Role | Rights |
|---|---|
| User | pages, contents, files, comments, messages, client portals, clients and SEO; prepares drafts without publishing them |
| Administrator | the same, plus publication, user accounts, the activity log, the page cache and turning AI suggestions on or off |

## Database

The files in `database/` create the database, in this order:

| File | Contents |
|---|---|
| `01_init.sql` | creates the database if it does not exist, then the tables of the public site and the client portals, with their online versions and the history |
| `02_seo.sql` | SEO and GEO tables |
| `03_admin_ui.sql` | back-office tables: accounts, sessions, HTML templates, activity log and the publication function |
| `04_site_data.sql` | demo site to customise: a home page, a news page with comments, and a client portal with a welcome page |

`npm run db:init` runs them on the database named in `DATABASE_URL` and copies the demo images from `database/filesbank` to `STORAGE_DIR`. Either everything succeeds or no table is created; a database that is already initialised is not modified. The command checks the connection first and explains any failure. Special characters in the password must be encoded in `DATABASE_URL` (see `.env.example`).

With psql, without Node.js (add `-v base=name` to the first command for a name other than `tercet`):

```sh
psql -U postgres -d postgres -f database/01_init.sql
psql -U postgres -d tercet -1 -v ON_ERROR_STOP=1 -f database/02_seo.sql -f database/03_admin_ui.sql -f database/04_site_data.sql
```

The tables then belong to the account used: the application must connect with that account, or be granted the necessary rights. Also copy `database/filesbank` to `storage/filesbank`.

There is no migration system: a change to these files only applies to new databases. For an existing database, run the matching `ALTER TABLE` yourself.

## Deployment

1. Run `npm ci`, then `npm run build` (server in `dist/`, interface in `dist-admin/`).
2. Set the variables of `.env.example`, with `NODE_ENV=production` and `PUBLIC_URL=https://…`
3. Once only: `npm run db:init`, then `npm run admin:create -- your-username`.
4. Run `npm start`. The server refuses to start on an empty database.
5. Put an HTTPS reverse proxy in front of the application. It must forward `X-Forwarded-For` and `X-Forwarded-Proto`, and its address must be in `TRUST_PROXY`. Otherwise login fails, because the session cookie is only sent over HTTPS.

To deploy only what is needed: `dist/`, `dist-admin/`, `locales/`, `database/`, `public/`, `views/`, `package.json`, `package-lock.json` and `LICENSE`, then `npm ci --omit=dev`. `npm run db:init` and `npm run admin:create` also need `src/`.

Back up the PostgreSQL database and the `STORAGE_DIR` folder (except `cache`). Give the application a PostgreSQL account without superuser rights.

Rate limits are kept in memory, so each server counts separately. With several servers, connect them to a shared store such as Redis; this requires a change in the code.

## Google or Microsoft sign-in (optional)

This applies to the back office and is off by default. Password sign-in keeps working alongside it.

**Turning it on.** Register the site with the provider, then in `.env` copy the client ID and the secret, set `GOOGLE_LOGIN_ENABLED=true` or `MICROSOFT_LOGIN_ENABLED=true`, and restart. Each provider is enabled separately. With `true` but no client ID or no secret, the server refuses to start.

**Turning it off.** Set it back to `false` and restart; the client ID and the secret can stay. Linked accounts are kept and work again if you turn it back on. Meanwhile, a person without a password can no longer sign in.

| Provider | Where | Redirect URI to register |
|---|---|---|
| Google | [Google Cloud Console](https://console.cloud.google.com/auth/clients): OAuth client of type "Web application" | `PUBLIC_URL/admin/auth/google/callback` |
| Microsoft | [Microsoft Entra](https://entra.microsoft.com): app registration, "Web" platform | `PUBLIC_URL/admin/auth/microsoft/callback` |

Replace `PUBLIC_URL` with the real address, for example `http://localhost:3000` locally. `MICROSOFT_TENANT` restricts access to one organisation; it must match the account types chosen in Entra. A Microsoft secret expires: note its end date.

**Giving someone access.** In **Users**, open their record (the password can stay empty when you create it), then click **Create a sign-in link**. The link works once, for 48 hours. The person opens it and chooses Google or Microsoft, which links that account. From then on, they use the button on the login page.

The link gives access to the account, so send it privately. An unknown Google or Microsoft account never gets in and never creates a user. **Unlink** cuts off access immediately.

## E-mails (optional)

| E-mail | Recipient |
|---|---|
| Contact message, comment to moderate | `MAIL_TO` |
| Password reset link of a client portal, valid for 30 minutes | the client |

In `.env`, then restart:

```ini
SMTP_URL=smtps://user:password@smtp.example.com:465
MAIL_FROM=site@example.com
MAIL_TO=contact@example.com
```

- `SMTP_URL`: `smtps://` for port 465, `smtp://` for port 587. Encode the special characters of the password, as in `DATABASE_URL`.
- `MAIL_FROM`: the sender, an address the SMTP server allows.
- `MAIL_TO`: if empty, no notification is sent; the password reset link is still sent.

Without `SMTP_URL` or `MAIL_FROM`, no e-mail is sent, and the server says so at startup. Messages and comments remain visible in the back office, but clients do not receive their reset link. A sending error is written to the server log and does not block the visitor.

The back office sends no e-mail: pass on the Google or Microsoft sign-in link yourself.

## SEO and GEO

The **SEO and GEO** menu gives each public page two scores out of 100, computed by the rules in `src/seo/audit.ts` on the rendered HTML of the draft. Without AI suggestions, no data is sent to an external service.

Each public page has its own record: title, description, short answer, questions and answers, cited sources, author, schema.org type, sharing texts and image, canonical address, meta tags and exclusion from search engines. The application also produces the sharing tags, the schema.org data, `sitemap.xml`, `robots.txt` and `llms.txt`.

The scores guide your work; they do not guarantee a ranking. The effect of `llms.txt` has not been demonstrated. `robots.txt` is an instruction that crawlers can ignore.

### AI suggestions (optional)

They are off by default. To turn them on, set `AI_API_KEY` in `.env`, restart, then have an administrator tick the option in **Site settings**. A button then suggests a title, a description, a short answer, questions and answers, sharing texts and writing advice. Nothing is saved without your approval.

On each request, the text of the page (its draft) and its SEO fields are sent to Anthropic, which may keep them for 30 days with the default model. Each request is billed to the account of the key, up to `AI_MONTHLY_LIMIT` requests per month. If the model declines a request, the API may hand it to another Claude model. Check the suggested facts: an AI can be wrong.

## JSON API

Read-only. It only returns what the site shows: no drafts and no hidden items.

| Address | Response |
|---|---|
| `GET /api/pages` | visible public pages |
| `GET /api/pages/:slug` | one page, its sections and their contents |
| `GET /api/pages/:slug/comments` | published comments of the page, oldest first |
| `POST /api/search` with `{"search": "word"}` | 50 results at most; 30 searches per minute per IP address |

```sh
curl http://localhost:3000/api/pages/news/comments
```

The same addresses under `/api/space/…` (`/api/space/pages`, etc.) return the portal of the signed-in client, and answer 401 without a session.

A comment contains `id`, `article_id` (the `id` of the content it refers to), `name`, `company`, `body` and `created_at`. The author's e-mail address is never returned. The list is empty if comments are closed on the page. `body` is plain text: escape it before displaying it in HTML.

JavaScript from another domain cannot read this API (no CORS headers).

## Languages

| Part | Language |
|---|---|
| Back office and its login page | English by default, or French |
| Public site, forms, client portals and e-mails | English |
| Command-line messages and server log | English |
| Full-text search | English word forms |

Each person chooses their back-office language on the login page or in **My account**. `ADMIN_LOCALE=fr` changes the default.

The back-office texts are in `locales/en.json` and `locales/fr.json`. To add a language, create its file, then declare it in `src/config.ts`, `admin/src/types.ts`, `admin/src/i18n.ts` and `database/03_admin_ui.sql` (constraint on `users.locale`).

The texts of the public site and the client portals are not switched by a setting. To translate them, edit `views/`, `src/routes/space.ts`, `src/domain/forms.ts` and `public/assets/home.js`; error messages come from `locales/en.json` (see `src/messages.ts`), and dates from `src/view.ts`. The search language is in `database/01_init.sql` and `src/domain/pages.ts`. The language declared to search engines is set in the site-wide SEO settings.

## Uploaded files

10 MB per file at most:

| Kind | Extensions |
|---|---|
| Images | jpg, jpeg, png, gif, webp, avif, svg, bmp |
| Documents | pdf, epub, rtf, doc, docx, xls, xlsx, ppt, pptx, odt, ods, odp, txt, csv |
| Audio and video | mp3, wav, ogg, mp4, mkv, ogv, webm |
| Archives | zip, gz, tar |

SVG files are cleaned (scripts, external links and active elements removed) and served with a CSP that blocks any script. BMP files are converted to PNG.

## Page cache and compression

The HTML of each public page is kept in a file for 10 minutes at most, under `storage/cache/tercet-pages` (or in `CACHE_DIR`). This folder cannot be reached from the web, and the server empties it at every start. The cache is on in production only, unless `PAGE_CACHE` says otherwise.

PostgreSQL announces every change to the public site (`LISTEN`/`NOTIFY`), and every server then empties its cache. If this connection is lost, the cache is bypassed. An administrator can empty it in **Publishing**. With several servers, give each its own `CACHE_DIR`.

`LISTEN` does not work behind PgBouncer in transaction mode: use session mode, or `PAGE_CACHE=off`.

Public pages, CSS and JavaScript are compressed (Brotli or gzip). The client portals and the back-office API are not, because their responses contain secret tokens that compression helps to guess (BREACH attack). Do not compress them in the reverse proxy either.

## Creating a page template

Add a `.liquid` file to `views/site/pages` (public) or `views/space/pages` (client portals): it appears in the back office. Every displayed value is escaped. The `raw` filter is reserved for `html`, which has already been cleaned when saved.

In `index.liquid`, the position of each section sets its role: see [How a page is built](#template-the-layout). Its styles and animations are in `public/assets/home.css` and `home.js`, written for this project. The public site uses only two front-end libraries, both free and open source: Bootstrap (MIT) and Leaflet (BSD-2-Clause).

## Tests

| Command | What it covers |
|---|---|
| `npm test` | the three Vitest suites below |
| `npm run test:unit` | passwords, HTML cleaning, files, input rules, cache, e-mails, SEO/GEO audit |
| `npm run test:admin` | Vue components, composables and router guards |
| `npm run test:integration` | routes, access rights, sessions, security headers, server start and stop, and database creation, on a temporary PostgreSQL |
| `npm run test:e2e` | user journeys in Chromium (run `npx playwright install chromium` the first time) |
| `npm run typecheck` | types |
| `npm run audit` | known vulnerabilities in the dependencies |

The tests start their own PostgreSQL and never touch the database in `.env`.

Server tests send their requests with Fastify's `inject()`, without opening a port, except those that start or stop the real server. Each file has its own database; `tests/integration/helpers.ts` creates the application, the accounts and the pages. Only failures are simulated, such as a lost database or a refused e-mail.

Component tests use [Vue Test Utils](https://test-utils.vuejs.org/) and happy-dom. They click and type as a person would, and simulate only the network (`tests/admin/helpers.ts`). What needs a real browser, such as the HTML editor, is tested with Playwright.

## Security

| Risk | Protection |
|---|---|
| Stolen passwords | Argon2id, 12 characters at least, common words refused |
| Brute force | limit per account and IP address, and per IP address alone |
| Request flooding | 600 requests per minute per IP address, static files excluded |
| Session theft or fixation | identifier renewed at login and hashed in the database; `HttpOnly`, `SameSite` and, over HTTPS, `Secure` cookie; 30 minutes of inactivity, 12 hours at most |
| External sign-in | OpenID Connect with PKCE, `state` and `nonce`; token signature verified; account recognised by its permanent identifier, never by e-mail; single-use invitation, hashed in the database |
| CSRF | token on every authenticated write, and origin check |
| XSS | escaping by default in Liquid, HTML cleaned when saved, CSP without inline scripts |
| Malformed requests | TypeBox schema on every route that reads data: 400 response before any processing |
| SQL injection | parameterised queries, column names fixed in the code |
| Template injection | entered content is never read as Liquid; no template can be edited from the web |
| Malicious files | real type checked, name regenerated, images re-encoded, 10 MB at most, SVG cleaned, `sandbox` CSP |
| Access to another client's data | every client portal query is filtered by the signed-in portal and client |
| Password reset | hashed, single-use token, valid for 30 minutes; same response if the account does not exist |
| Spam | signed token, honeypot field and submission limit, instead of a captcha |

The CSP still allows inline styles, because contents and the Jodit editor use them. Maps load their tiles from openstreetmap.org, which therefore receives the visitors' IP addresses. The Jodit editor (MIT) is served by the application, without any external service.

## License

Copyright (C) 2026 Romuald Gebleux

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [`LICENSE`](LICENSE) for the full text.

The libraries it uses keep their own licenses.
