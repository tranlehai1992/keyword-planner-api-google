# Keyword Planner SEO — Zero-Dependency Local-First SEO & Google Analytics Suite

[![Zero Dependencies](https://img.shields.io/badge/dependencies-0%20node__modules-10b981.svg)](#architecture)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-3b82f6.svg)](https://nodejs.org/)
[![Database](https://img.shields.io/badge/Storage-SQLite%20%2B%20Brotli-8b5cf6.svg)](#architecture)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b.svg)](./LICENSE)

An open-source, **zero-dependency (`0 node_modules`)**, local-first SEO research and analytics workstation built entirely on modern Node.js primitives (`node:http`, `fetch`, `node:sqlite`, `node:zlib`) and Vanilla JavaScript/CSS.

It unifies **Google Ads Keyword Planner API (`v26`)**, **YouTube Keyword Research & Channel Analytics (`Data API v3` + `Analytics API v2`)**, **In-App Google Ads Transparency Center (`SerpApi`)**, **Google Search Console (GSC)**, **Google Analytics 4 (GA4)**, **Smart Paginated SERP Rank Tracking (`Serper.dev` + `DataForSEO`)**, **Multi-User Team RBAC**, and **Google Gemini AI** into a single self-hosted web application where **100% of API keys, OAuth tokens, and keyword databases stay privately on your own machine**.

> 🇻🇳 **Tài liệu Tiếng Việt**: Xem hướng dẫn cài đặt & kết nối API chi tiết từ A–Z tại [**`HUONG-DAN-CAI-DAT-VA-KET-NOI-API.txt`**](./HUONG-DAN-CAI-DAT-VA-KET-NOI-API.txt) và đặc tả kỹ thuật đầy đủ tại [**`docs/TECHNICAL_CONTEXT.md`**](./docs/TECHNICAL_CONTEXT.md).

---

## Key Features

### 1. Keyword Research & 100% Raw Data Integrity (Google Ads API `v26`)
- **Keyword Discovery & URL Seed**: Queries `generateKeywordIdeas` (up to 10,000 ideas/request, 12–48 months of monthly volume history) plus automatic Google Autocomplete fallback for policy-restricted niches.
- **Bulk Historical Metrics & CSV Import**: Measures up to `2,500` keywords per API request with streaming progress and automatic 30-day fresh / 365-day archived SQLite caching.
- **Exact Keyword Planner Metrics**: Displays raw `avgMonthlySearches`, monthly search volumes, exact calendar **3-Month Change** & **Year-over-Year (YoY) Change** (fetched within a single API operation), `competition`, `competitionIndex`, `averageCpcMicros`, `low/highTopOfPageBidMicros`, `deviceSearches`, and official `closeVariants` volume deduplication.
- **Strict Provenance Separation**: Visually distinguishes **Raw API** (`GỐC`), **Inferred Heuristics** (`TỰ SUY` — toggleable in 1 click), and **AI / Manual** (`AI / GÁN`) signals. Accented and unaccented Vietnamese keywords are never silently merged.

### 2. Smart Paginated Check Rank (`Top 30` / `Top 50` / `Top 100`)
- **Post-`&num=100` Pagination with Early-Stop**: Properly crawls `page: 1..N` via `Serper.dev` (with seamless failover to `DataForSEO`), deduplicates cross-page URLs, and **stops immediately** on the page where the target domain is found — cutting API credit usage by 60%–90%.
- **Smart Cache Continuation**: Reuses 7-day cached pages and resumes from `Page k+1` when upgrading depth (e.g., `Top 30 → Top 50 → Top 100`), plus background multi-batch queueing and interactive KPI `Top 3 / Top 5 / Top 10` donut & distribution charts.

### 3. YouTube Keyword Research, Channel Outlier Hunter & Own Channel Analytics
- **YouTube Suggest × Google Ads (`4 Tabs`)**: Expands Vietnamese YouTube Autocomplete (`ds=yt`, Standard & Deep A–Z) paired with raw Google Ads volume, transparent `[TỰ SUY]` Est. YT Volume & Video Intent classification, and batch Top-10 competitor video audits (`Shorts` vs `Long-form`, `Views/Day`, `Views/Sub`, hidden tags).
- **Competitor Channel Outlier Hunter**: Scans 50–100 latest videos for only `3–5 units` (multi-key rotating YouTube Data API v3 pool with Pacific Time daily unit ledger), separates Long-form vs Shorts median baselines to spot `2x–20x` outlier topics, and highlights `[TỰ SUY]` low-interaction / suspected paid-ad anomalies.
- **Own YouTube Channel Analytics (`YouTube Analytics API v2`)**: Multi-Gmail / Brand Account OAuth showing real YouTube Search terms driving views, Top 100 videos with audience retention `%`, traffic sources, and automatic Content Gap analysis.

### 4. Standalone Competitor Ads Library (`Google Ads Transparency Center`)
- **Multi-Platform In-App Ads Spy**: Queries `Google Ads Transparency Center` via `SerpApi` (Free 250 searches/month + multi-key rotating pool with `0`-credit `/account.json` sync) across **YouTube, Google Search, Shopping, Play & Maps**.
- **Zero-Waste Deduplicated History & YouTube Video Extraction**: Auto-caches results (`7 days` / `30 days` for creative details) with automatic 30-day history deduplication (`0` credits on repeat lookups) and extracts direct `youtube.com/watch?v=...` links from video ad creatives to cross-verify competitor videos.

### 5. Google Search Console (GSC) & Google Analytics 4 (GA4)
- **Independent Multi-Account OAuth & Bulk URL List Lookup**: Connect multiple Gmail accounts across separate Google Cloud OAuth clients for Google Ads, GSC, and GA4; paste up to `1,000` URLs to batch-inspect GSC, GA4, or Full-Funnel metrics in exact pasted order.
- **GSC Workspace**: Top Queries (cross-matched with local Ads volume), canonicalized Pages (stripping `?srsltid`, tracking params & `#anchors`), Cannibalization Audit, and 100% single-URL query expansion.
- **GA4 Workspace & Custom Explorer**: 6 built-in SEO views (`KPI Summary`, `Landing Pages`, `Pages & Screens`, `Source / Referral`, `Site Search`, `Channels & Devices`), deduplicated `TOTAL` rows, custom view builder, and a dynamic **`Dimensions × Metrics × Filters` Custom Report Explorer** with persistent SQLite report templates and permanent **Period Snapshots** beyond Google's 16-month retention limit.
- **Full-Funnel `GSC × GA4` Matrix**: Joins GSC organic visibility directly against GA4 sessions, engagement rate, key events, and revenue per canonical URL, paired with an internal Site Search demand radar.

### 6. Gemini AI Clustering, Context-Aware Chat & Multi-User Team RBAC
- **Topic & Landing Page Clustering**: Batches keywords with cross-batch cluster continuity (`Category` / `Product_SKU` / `Blog_Guide` + SEO URL slug suggestions).
- **Floating AI Assistant**: Persistent multi-thread SQLite chat drawer that can attach the active table (Keywords, Check Rank, YouTube, GSC, GA4, or Full-Funnel) as live analysis context, with multi-key rotation and automatic free-tier model failover.
- **Per-Account Team RBAC & Dual-SQLite Architecture**: Localhost always runs as `Admin`; remote access supports per-user accounts (`scrypt` hashed passwords, `HttpOnly` 30-day cookies), per-website GSC/GA4/YouTube/Project scoping, daily quota caps, optional user self-connected OAuth resources, and a split **Core DB + Local SSD Team DB (`WAL`)** isolating high-frequency team runtime data from cloud sync.

### 7. Raw Data Export & Native Windows Desktop Launcher
- **Unified Export (`Google Sheets` / `.xlsx` / `.csv`)**:
  - 1-click **Copy for Google Sheets** writing locale-proof numeric metadata (`data-sheets-value`) so integers/decimals paste cleanly across both Vietnamese and US locales.
  - **Zero-dependency OpenXML `.xlsx` builder** (`node:zlib` PKZIP) generating pure raw multi-sheet workbooks without bloated formatting.
- **Optional Windows Mini-App Launcher**: Pure C# WinForms source (`scripts/launcher/KeywordPlannerLauncher.cs`) compilable locally via Windows' built-in `.NET Framework csc.exe` (`scripts/build-launcher.bat`) for headless startup, System Tray control, API status indicators, and safe shutdown.
- **Optional Remote Access via Cloudflare Tunnel**: Built-in `cloudflared` manager with HMAC-SHA256 password gate and automatic `X-Robots-Tag: noindex`.

---

## Architecture

- **Runtime**: Node.js `>= 22.5.0` (tested on Node `v22` / `v24` / `v26`), **0 external npm packages**.
- **Storage**: Built-in `node:sqlite` with lossless **Binary Brotli** payload compression (~88%–93% size reduction) and cloud-drive-safe atomic journal handling (automatic JSON fallback if `node:sqlite` is unavailable).
- **Frontend**: Pure Vanilla HTML/CSS/JS SPA with Light / Dark / System themes and zero build step.

```text
├── src/
│   ├── start.mjs                 # HTTP server, REST API router, RBAC firewall, static serving & remote auth gate
│   ├── db.mjs                    # Core SQLite + Binary Brotli compression + multi-key pools + users
│   ├── team-db.mjs               # Isolated Local SSD SQLite (WAL) for team sessions, quotas, history & self-OAuth
│   ├── config.mjs                # .env & OAuth credential resolver + TEAM_DATA_DIR locator
│   ├── remote-auth.mjs           # Scrypt per-user auth, HMAC-SHA256 cookies/OAuth state & per-site RBAC sanitizers
│   ├── providers/                # Google Ads v26, GSC, GA4, YouTube Data/Analytics, SerpApi Ads, Trends, Serper, DFS, Tunnel
│   ├── analyzer/                 # Heuristic SEO analyzer & Gemini AI multi-key pool
│   └── exporter/                 # Zero-dependency PKZIP OpenXML (.xlsx) workbook generator
├── public/                       # Vanilla SPA (index.html, styles.css, app.js, gsc-ga4.js, youtube-keywords.js, team-admin.js, ai-chat.js)
├── scripts/                      # Windows C# launcher source, build script & API test CLI
└── docs/                         # Technical architecture & Cloudflare deployment guides
```

---

## Quick Start

### Prerequisites
- **Node.js `v22.5+`** (recommended `v24+` or `v26+`)

### 1. Clone & Configure
```bash
git clone https://github.com/tranlehai1992/keyword-planner-api-google.git
cd keyword-planner-api-google
cp .env.example .env
```

### 2. Start the Local Server
```bash
npm start
```
The application launches locally at **`http://localhost:3000`** and automatically opens in your default browser.

### 3. Connect Your APIs in the Web UI
Open **`⚙ Cài đặt API`** inside the app to configure your own credentials (stored strictly in local `.env`, `.tokens.json`, and `data/keyword-planner.sqlite`):
- **Google Ads API**: OAuth 2.0 Client ID/Secret (Redirect URI: `http://localhost:3000/api/auth/google/callback`) + Customer ID.
- **GSC / GA4** *(optional)*: Dedicated or shared Google Cloud OAuth credentials.
- **Serper.dev / DataForSEO** *(optional)*: For Check Rank Top 30 / 50 / 100.
- **Google Gemini AI** *(optional)*: Free-tier AI Studio API key(s) for clustering & chat.

### Optional: Build Windows System Tray Launcher
On Windows (no Visual Studio required — uses built-in `.NET Framework csc.exe`):
```bat
scripts\build-launcher.bat
```
This compiles `Keyword-Planner-Launcher.exe` directly from `scripts/launcher/KeywordPlannerLauncher.cs`.

---

## Privacy & Security

- **100% Local-First**: Zero analytics telemetry, zero third-party backend servers, zero hardcoded keys.
- **Credential Isolation**: `.env`, `.tokens.json`, `client_secret_*.json`, `data/`, and `bin/` are strictly gitignored.
- **Direct Official APIs**: All requests go directly from your machine to Google Ads, Google Search Console, Google Analytics 4, Gemini, Serper.dev, or DataForSEO using your own credentials.

---

## License

Released under the [**MIT License**](./LICENSE).
