# VeltisMC Official Website

Official website and developer portal for **Veltis**, the optimization-focused Minecraft server software developed by the VeltisMC organization.

> _"Lift the code. Drop the optimization."_

---

## Features

- **Developer-Centric Visual Identity:** Deep charcoal/near-black theme with electric violet accents, geometric typography, and zero SaaS fluff.
- **PaperMC-Inspired Downloads:** Compact build browser with Minecraft version tabs, a pre-alpha/alpha/beta/release channel toggle, direct JAR downloads, and SHA-256 copy action.
- **Release Metadata Sync:** A `veltis-release` repository event from `VeltisMC/Veltis` validates the published build's metadata and stages it as a pull request into `public/releases/<channel>.json`; the download page reads that first, falls back to the GitHub releases API, and never fabricates a build when neither is available.
- **Searchable Documentation:** Complete multi-section documentation covering Getting Started, Server Administration, System Architecture, and Migration.
- **Global Command Palette (`Ctrl+K` / `⌘K`):** Instant client-side search across documentation articles, subheadings, and site pages.
- **Developer Portal:** Proposed native capability-based plugin API specification, multithreading guidelines, and Gradle/Maven setup examples.
- **Community Hub:** Contribution instructions, changelog timeline, and GPL-3.0 license statement.
- **Vercel-Ready Deployment:** Client-side SPA routing (`vercel.json`), semantic markup, Open Graph tags, `robots.txt`, and `sitemap.xml`.

---

## Technology Stack

- **Framework:** React 19 + TypeScript
- **Bundler:** Vite 8
- **Styling:** Tailwind CSS v4 (`@tailwindcss/vite`)
- **Icons:** Lucide React
- **Routing:** React Router DOM v7
- **Code Highlighting:** Prism React Renderer

---

## Release Metadata Sync

The server repository builds and publishes each release, then sends this site a
`veltis-release` repository event. `.github/workflows/sync-release.yml` validates
the payload, stages `public/releases/<channel>.json` (latest build plus capped
history for that channel only) on a dedicated `release-metadata/<channel>`
branch, opens a pull request against `main`, and lets the protected-branch rules
decide when the metadata lands. Vercel deploys a preview for the PR and the
production site on merge.

At read time the download page prefers those files, falls back to the GitHub
releases API, and finally shows an honest "no published releases" state. It never
invents a version, a filename, or a download URL.

The SHA-256 digest comes from the publisher too: the release workflow hashes the
exact uploaded JAR and includes it in the metadata. Browsing the GitHub API
fallback uses each asset's published `digest` instead. Both are optional — a
build published before this field existed simply shows no checksum rather than a
fabricated one — and the build details show it with a copy action.

---

## Release Manifest Consumption

Starting with the manifest pipeline in `VeltisMC/Veltis`, every GitHub Release
also publishes a `manifest.json` (schema_version 1) describing that exact
release: version, channel, commit, Minecraft version, runtime Java requirements,
build facts, and every artifact with its URL, size and SHA-256. The website
consumes it as follows:

- **`src/services/manifestSchema.ts`** validates every manifest against the
  same rules the publisher's CI enforces (mirroring
  `.github/scripts/generate-release-manifest.sh`). A manifest that fails any
  rule is never rendered or merged.
- **`src/services/releaseCatalog.ts`** builds the full release history from
  the paginated releases list (newest first, timestamps primary and a
  version-aware fallback), hydrates each release's `manifest.json` — eagerly
  for the newest releases, lazily when a build's details are expanded — and
  merges the proven facts onto the download page's builds. The channel a
  channel file published is never rewritten.
- **`/api/manifest`** and **`/api/releases`** (Vercel functions in `api/`)
  fetch GitHub server-side with edge caching (`s-maxage=300,
  stale-while-revalidate`), because browsers cannot fetch release assets
  directly (no CORS) and the unauthenticated API budget is small. An optional
  server-side `GITHUB_TOKEN` raises the rate limit; it is never exposed to the
  browser.
- **Caching and failure handling:** the client keeps the last known good
  catalog in memory and `sessionStorage` (fresh for 5 minutes, usable as a
  stale fallback for 24 hours), sends conditional requests (ETag) on the
  direct GitHub path, and states plainly when it is serving cached data.
  Releases published before the manifest pipeline simply have no manifest —
  the site shows that absence instead of filling it in.
- **The stable endpoint** `https://github.com/VeltisMC/Veltis/releases/latest/download/manifest.json`
  tracks only stable releases; the website never shows it as a prerelease and
  the channels never cross-contaminate. The Veltis CI verifies this endpoint on
  every release-channel publish (see `docs/release-manifest.md` there).

No database or backend beyond these two serverless functions is required, and
nothing in the release metadata is hardcoded in components: versions, Java
requirements and artifact lists all come from the published data.

### Required setup

- `main` must be a protected branch with a required status check named `CI`
  (from `.github/workflows/website-ci.yml`) and, if desired, a required review.
  The sync workflow never disables or bypasses those rules.
- The `release-metadata/*` branch prefix must be writable by the workflow's
  `GITHUB_TOKEN` (it is not itself protected).
- The server repository must be granted a token that can send `repository_dispatch`
  to this repository. Only the sender needs a secret; this workflow runs entirely
  on its own `GITHUB_TOKEN`, with no repository secret.
- The metadata commit is signed by GitHub through the GraphQL
  `createCommitOnBranch` mutation, so it shows as *Verified* without GPG.
- No repository files under `public/releases/` should be edited by hand.

---

## Local Development

Ensure you have Node.js 20+ installed.

```bash
# Install dependencies
npm install

# Start Vite development server
npm run dev
```

Visit `http://localhost:5173` in your browser.

The release-data functions in `api/` run locally under `vercel dev` (default
port 3000); the Vite dev server proxies `/api/*` to them. Without them the
site still works — the client falls back to the public GitHub API directly.

---

## Build & Verification

```bash
# Type check and build production bundle
npm run build

# Run linter
npm run lint

# Preview the production build locally
npm run preview

# Check that the production preview serves direct application routes
npm run test:preview
```

---

## Deployment to Vercel

This repository is pre-configured for seamless deployment to **Vercel**:

1. Import the repository on [Vercel](https://vercel.com).
2. Framework Preset: **Vite**.
3. Build Command: `npm run build`.
4. Output Directory: `dist`.
5. Deploy! `vercel.json` enables `cleanUrls` and rewrites only the application's
   declared routes to the extensionless `/index`; static assets, release
   metadata, API paths, and unknown routes are left to Vercel's normal file and
   404 handling. The rewrite destination must not be `/index.html`: with
   `cleanUrls` the deployed file has no extension by the time rewrites run, so
   an `.html` destination 404s. The route test checks the rewrite list against
   the application, and `npm run test:preview` verifies direct requests against
   a built production preview.

---

## Repository & Branding Configuration

Site metadata, external links, and version defaults are centrally maintained in `src/config/site.ts`:

```typescript
export const siteConfig = {
  name: 'Veltis',
  url: 'https://www.veltismc.org',
  github: 'https://github.com/VeltisMC/Veltis',
  discord: 'https://discord.com/invite/239MkjVmZw',
  defaultMinecraftVersion: '26.4',
  javaRequirement: 'Java 25+',
  ...
}
```

---

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)**.
