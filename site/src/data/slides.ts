// Homepage slideshow content, hand-authored. Replaces the Gamma.app embed —
// see PROJECT.md backlog. Source copy: healthy-cooking-linkedin-and-deck-brief.md,
// "Deck content brief" section. Update this file (not Gamma) to refresh the deck.

export interface BulletItem {
  lead: string;
  body: string;
}

interface SlideBase {
  id: string;
  eyebrow?: string;
  title: string;
  intro?: string;
  outro?: string;
}

export interface BulletSlide extends SlideBase {
  kind: 'bullets';
  items: BulletItem[];
}

export interface TableSlide extends SlideBase {
  kind: 'table';
  columns: string[];
  rows: string[][];
}

export interface TwoListSlide extends SlideBase {
  kind: 'two-lists';
  lists: { label: string; items: string[] }[];
}

export type Slide = BulletSlide | TableSlide | TwoListSlide;

export const slides: Slide[] = [
  {
    id: 'title',
    kind: 'bullets',
    eyebrow: 'EXECUTIVE SUMMARY · NOVEMBER 30, 2026 · OWNER: BLANE WARRENE',
    title: 'Healthy Cooking',
    intro:
      'A personal system for unified cooking knowledge, voice-driven meal logging, recipe discovery, menu planning, and selective publishing. Live at thedigitalwell.com and as a native iPhone app in TestFlight, running under $0.10/month.',
    items: [],
  },
  {
    id: 'problem',
    kind: 'bullets',
    title: 'The Problem: Four Places, No Truth',
    intro:
      'A personal healthy-cooking practice scatters writing, recipes, research, and daily food data across notes apps, browsers, and memory, with no single source of truth.',
    items: [
      {
        lead: 'Fragmented content',
        body: 'cooking writing, adapted recipes, and research notes live in 4+ disconnected places. Things get rewritten, lost, or never written down at all.',
      },
      {
        lead: 'Friction-heavy logging',
        body: 'daily food tracking via existing apps is slow and error-prone for macros. Entering a real meal accurately takes more effort than the insight is worth.',
      },
      {
        lead: 'Awkward publishing',
        body: 'most content should stay private, but select pieces deserve a public URL. There was no clean way to publish selectively without copy-pasting.',
      },
    ],
  },
  {
    id: 'solution',
    kind: 'bullets',
    title: 'The Solution: One Repo, Many Jobs',
    intro:
      'A single private GitHub repository unifies everything: content, logging, discovery, planning, a conversational layer, and publishing, without coupling the components to each other.',
    items: [
      {
        lead: '📝 Content store',
        body: 'articles, research, and recipes as markdown with Zod-validated frontmatter. The single source of truth for all written material. Working.',
      },
      {
        lead: '🎙️ Meal logger',
        body: 'speak a meal or name a saved recipe ("I had my lemon-herb chicken") and get a structured, nutrition-enriched row in Google Sheets. Voice → parse → confirm → log. Working.',
      },
      {
        lead: '🔍 Recipe discoverer',
        body: 'parses structured and prose recipes across eleven trusted sites, extracting only ingredient and nutrition facts, always crediting and linking the source. JSON-LD, microdata, LLM prose fallback, optional targeted web search, a relevance floor that hides weak matches, and auto-save for strong ones. Working.',
      },
      {
        lead: '🗓️ Menu planner',
        body: 'a focus session builds a week of meals against daily nutrition targets, gap-filled with live discovery and validated against USDA tolerances. Working.',
      },
      {
        lead: '💬 Conversational layer',
        body: 'a local MCP server (nine tools) and a Cloud Run API behind the native iPhone app (Siri and widgets), the voice shortcut, and the browser app at /app, all over the same callable cores. Working.',
      },
      {
        lead: '🌐 Public site',
        body: 'Astro 7 static build filtering to published: true only. Same markdown files, no copy-paste. Live at thedigitalwell.com, auto-deploys on every push.',
      },
    ],
  },
  {
    id: 'architecture',
    kind: 'bullets',
    title: 'Component Architecture: How the Pieces Connect',
    items: [
      {
        lead: '/content',
        body: 'markdown source for articles, research, recipes, and menus. The published: true flag is the only gate between private and public.',
      },
      {
        lead: '/tracker',
        body: 'voice → log pipeline plus the I/O-free callable cores (log-core.ts) reused by every other surface. Fully end-to-end on macOS.',
      },
      {
        lead: '/discovery',
        body: 'parse → extract → rank → save. JSON-LD, microdata, and LLM prose extractors, plus an optional ingredient-targeted web search source. Outputs drafts to /content/recipes/.',
      },
      {
        lead: '/planner',
        body: 'menu development: targets from profile → library-first selection → discovery gap-fill → USDA validation → draft menu. Also produces the weekly digest.',
      },
      {
        lead: '/agent',
        body: 'local stdio MCP server exposing nine tools (read + write, host-approval-gated) over the shared cores.',
      },
      {
        lead: '/endpoint',
        body: 'node:http API over the cores: voice logging plus /today, /digest, and /discover for the iPhone app, the voice shortcut, and the browser app at /app. Deploys to Google Cloud Run (keyless Sheets write via the runtime service account).',
      },
      {
        lead: '/ios',
        body: 'native SwiftUI app (iOS 26) over the same API: Today and Log screens, a "Log a meal in Healthy Cooking" Siri command, and home and Lock Screen widgets. Generated with XcodeGen; distributed through TestFlight.',
      },
      {
        lead: '/site',
        body: 'Astro 7 static build plus the /app browser client, deployed on Cloudflare Workers.',
      },
      {
        lead: '/packages/shared',
        body: 'shared TypeScript types keep every workspace in sync without duplication.',
      },
    ],
  },
  {
    id: 'data-flow',
    kind: 'bullets',
    title: 'Data & Network Flow: Voice → Sheet, The Full Pipeline',
    intro:
      'Every external call is intentional. Speech stays local; only parsed text leaves the machine. Discovery and the iPhone endpoint mirror this exact shape.',
    items: [
      {
        lead: 'Pipeline',
        body: 'Record → Transcribe (local) → Parse (Claude Haiku) → Match each food to USDA (Haiku picks from USDA results, or none) → Confirm → Append to Google Sheets.',
      },
      {
        lead: 'Speech never leaves the device',
        body: 'whisper.cpp runs entirely on Apple Silicon, fast, free, and private. Only the structured transcript is sent to Claude Haiku for parsing. Food data stays on-device until the user confirms and it is appended to Google Sheets.',
      },
      {
        lead: 'Four surfaces, one core',
        body: 'the macOS CLI, the native iPhone app (including Siri), the voice shortcut, and the browser app at /app all call the same I/O-free cores. The Cloud Run API writes to Sheets keylessly via the runtime service account’s ADC.',
      },
    ],
  },
  {
    id: 'secrets',
    kind: 'bullets',
    title: 'Secrets: Nothing on Disk in Plaintext',
    intro:
      'Security posture is designed to survive a stolen laptop with FileVault on. No long-lived API keys touch the filesystem or version control.',
    items: [
      {
        lead: 'Anthropic & USDA keys',
        body: 'stored in macOS Keychain, encrypted at rest, never written to .env or committed to git.',
      },
      {
        lead: 'Google Sheets auth',
        body: 'gcloud ADC + service-account impersonation locally; the Cloud Run endpoint writes keylessly via its runtime service account. No JSON key file is ever downloaded to disk.',
      },
      {
        lead: 'Service account scope',
        body: 'zero project-level IAM roles; access scoped to a single spreadsheet. Blast radius is minimal.',
      },
      {
        lead: 'Nothing in git or CI',
        body: 'no secrets in .env, no secrets in CI. Credentials resolve via env → Keychain → ADC at runtime. Cloud Run secrets live in Secret Manager; the iPhone app keeps its API token in the iOS Keychain, shared only with its own widget.',
      },
    ],
  },
  {
    id: 'decisions',
    kind: 'table',
    title: 'Key Design Decisions',
    columns: ['#', 'Decision', 'Choice', 'Why'],
    rows: [
      ['1', 'Source of truth', 'Markdown in git', 'portable, greppable, AI-friendly; never trapped by a tool'],
      ['2', 'Tracker surface', 'Local CLI on Mac, then phone and browser', 'CLI first for the lowest friction; the Cloud Run API later carried the same cores to the phone'],
      ['3', 'Speech-to-text', 'whisper.cpp local', 'free, private (food data stays on-device), fast on Apple Silicon'],
      ['4', 'Meal parsing', 'Claude Haiku + Zod', '~$0.001/parse; robust to natural phrasing'],
      ['5', 'Nutrition source', 'USDA FoodData Central', 'authoritative, free, well-documented; never fabricated'],
      ['6', 'Log storage', 'Google Sheets', 'mobile review, easy charts/pivots, no database to operate'],
      ['7', 'Sheets auth', 'gcloud ADC + SA impersonation (local), runtime SA on Cloud Run', 'no long-lived JSON key on disk'],
      ['8', 'Recipe extractor', 'JSON-LD + microdata + LLM prose fallback', 'covers structured sites and free-writing cooks; extracts only ingredient facts'],
      ['9', 'Deploy target', 'Cloudflare Workers Static Assets', 'auto-deploys on push to main; static, cheap, fast'],
      ['10', 'Conversational layer', 'local stdio MCP server, host-approval-gated writes', 'reuses the cores; the user approves every write'],
      ['11', 'Repo visibility', 'Private GitHub', '"capture freely, publish selectively" posture'],
      ['12', 'iPhone client', 'Native SwiftUI via TestFlight', 'Siri, widgets, and the Keychain need a native app; a PWA cannot reach them'],
      ['13', 'USDA match selection', 'Claude Haiku picks from USDA results, or "none"', 'word overlap logged potato salad as coleslaw dressing; Haiku chooses USDA data and cannot invent it'],
    ],
  },
  {
    id: 'working-today',
    kind: 'two-lists',
    title: "What's Working Today",
    lists: [
      {
        label: '✅ Shipping now',
        items: [
          'Markdown content store with Zod-validated frontmatter (bad frontmatter fails the build).',
          'Public site live at thedigitalwell.com, auto-deploying on every push via Cloudflare Workers; sitemap + robots wired.',
          'Voice meal logging end-to-end: dry-run, test, and live-sheet modes, with a [y/n/edit] confirmation before any write.',
          'Named recipe recognition and macro lookup by recipe name, both from real USDA nutrition.',
          'Recipe discovery CLI: eleven trusted sites, JSON-LD, microdata, and LLM prose extraction, optional ingredient-targeted web search, a relevance floor + auto-save for strong matches, and two-stage save → normalize.',
          'Menu planner: a week of meals against daily targets (2,400 kcal / 100 g protein and the rest), validated against USDA tolerances.',
          'Conversational layer: a local MCP server with nine tools, plus a Cloud Run API.',
          'Browser app at /app: log a meal, see today’s totals, and run discovery from any phone or desktop, no install needed.',
          'Paprika bulk import (84 recipes) and a provenance check that keeps adapted and found write-ups original.',
          'Weekly digest, found-recipe write-ups, Sheet backup + dashboard, a public changelog page, and a local discovery UI at /discover.',
          'All secrets resolve via env → Keychain → ADC; nothing on disk in plaintext.',
          'Native iPhone app in TestFlight: Today and Log screens, a Siri command, and home and Lock Screen widgets.',
          'USDA matching by Claude Haiku: picks the same food from USDA results or logs an honest miss, retries by USDA’s own name, and matches cooked entries for grains, pasta, legumes, and meat.',
        ],
      },
      {
        label: '🚧 Not yet built',
        items: [
          'A public discovery interface (the UI runs locally only today).',
          'Per-user favorite-site lists.',
          'App Store release: accounts, a private log per person, a privacy policy, and data export and deletion.',
        ],
      },
    ],
  },
  {
    id: 'latest-update',
    kind: 'bullets',
    title: 'Latest Update: July to November 2026',
    intro:
      'Since the July snapshot, the work shifted from building new pieces to reach and upkeep. The headline changes:',
    items: [
      {
        lead: '📱 A native iPhone app',
        body: 'a SwiftUI app in TestFlight: say “Log a meal in Healthy Cooking,” hear the items and macros, confirm, done. Widgets show the day on the home and Lock Screens. Daily logging is back.',
      },
      {
        lead: '🎯 Honest nutrition matches',
        body: 'Claude Haiku now picks each food’s USDA entry. Potato salad stopped logging as coleslaw dressing (424 vs 150 kcal), whole milk stopped missing, and a cup of cooked rice dropped from 581 to 194 kcal.',
      },
      {
        lead: '📥 84 recipes imported',
        body: 'a Paprika bulk import with AI ingredient normalization. Originals land as drafts; found recipes credit and link the source.',
      },
      {
        lead: '🛡️ A provenance check',
        body: 'before every push, published adapted and found write-ups are compared against their sources so nothing reads as a near-copy.',
      },
      {
        lead: '🔒 Dependencies brought current',
        body: 'Astro 7 and a full upgrade took the security audit from 136 findings to zero, and the Cloud Run API was redeployed on the patched code.',
      },
    ],
  },
  {
    id: 'risks',
    kind: 'table',
    title: 'Risks & Mitigations',
    columns: ['Risk', 'Mitigation Today', 'At Scale'],
    rows: [
      [
        'USDA FDC lookup misses or wrong matches',
        'Haiku picks from USDA results or answers none; one retry by USDA’s own name; a miss logs empty, never borrowed; the review screen shows each match',
        'manual-entry workflow for foods USDA does not list',
      ],
      [
        'Composite meals ("my lentil bowl")',
        'recipe-nutrition computation sums FDC ingredients per serving',
        'already shipped; extend coverage as the library grows',
      ],
      [
        'Fetch-blocked sites (HTTP 403)',
        'sites blocked by header-fingerprinting WAFs (e.g. Food Network) get a full browser header set on fetch, which passes; unblocked sites skip cleanly, no bad data',
        'extend the browser-header allowlist as new blocks surface',
      ],
      [
        'Discovery LLM / web-search cost',
        'both are opt-in and capped per run',
        'monitor as discovery volume grows',
      ],
      [
        'Service account key-creation ability',
        'SA has zero project-level IAM roles; sheet-level access only',
        'quarterly rotation or move to OAuth-client',
      ],
      [
        'Sheet has no native backup',
        'Google versioning + a weekly CSV export to the repo on a launchd schedule (reinstated November 2026)',
        'move the schedule off the laptop if it ever needs to run with the Mac asleep',
      ],
      [
        'LLM parse occasionally wrong',
        '[y/n/edit] confirmation blocks bad writes',
        'edit flow supports manual override',
      ],
      [
        'Single-user threat model',
        'Keychain + ADC sufficient; TestFlight has one tester',
        'accounts, per-user log storage, a privacy policy, and data deletion before an App Store release',
      ],
    ],
  },
  {
    id: 'roadmap',
    kind: 'two-lists',
    title: 'Investment & Roadmap',
    lists: [
      {
        label: 'Cost to date',
        items: [
          'Built incrementally in short sittings from late May through November 2026, most of it between May and August; the iPhone app in November.',
          '~$0.06–0.10/month at typical use. Breakdown: Anthropic Haiku ~$0.06/mo · USDA FDC $0 · Google Sheets API $0 · GitHub $0 · Cloudflare Workers $0 (free tier). Web search (~$0.01/search) and prose LLM extraction are opt-in, on-demand only.',
        ],
      },
      {
        label: 'Next steps, in priority order',
        items: [
          'Test: a month of daily logging through the iPhone app and Siri, with no rows fixed by hand.',
          'Refine: fix what daily use surfaces first (a dish sometimes logs alongside its parts; earlier rows may carry raw-rice calories).',
          'Make it multi-user: accounts, a private log per person, a privacy policy, and data export and deletion.',
          'Release: submit to the App Store once the first three hold.',
        ],
      },
    ],
  },
  {
    id: 'durable',
    kind: 'bullets',
    title: 'Why This Design Is Durable',
    intro:
      'The architecture stays useful as tools, habits, and scale change, with no single vendor holding the system hostage.',
    items: [
      {
        lead: 'No content lock-in',
        body: 'markdown in git works with any future site generator, any AI tool, any editor. Switching off Astro is a build-script change, not a migration.',
      },
      {
        lead: 'No data lock-in',
        body: 'Google Sheets is the log today; tomorrow it could be Notion, SQLite, or Postgres. The MealRow type is the contract; storage is pluggable.',
      },
      {
        lead: 'Secrets survive a stolen laptop',
        body: 'with FileVault on, no long-lived keys are exposed. Keychain + ADC + a scoped service account keep the worst-case breach small.',
      },
      {
        lead: 'Independent components',
        body: 'tracker, discovery, planner, site, and the agent layer evolve at different rates over shared cores. A breaking change in one doesn’t touch the others.',
      },
    ],
    outro:
      'The full voice → meal → Google Sheet path, recipe discovery, menu planning, a conversational layer, and a native iPhone app all work today. Daily logging is back. Next: test it for a month, refine what that surfaces, and prepare an App Store release. Live at thedigitalwell.com.',
  },
];
