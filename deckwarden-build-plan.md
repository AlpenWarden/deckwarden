# Deckwarden.gg — Build Plan

**Companion to:** [deck-building-website-feature-plan.md](deck-building-website-feature-plan.md) (the feature vision — kept as reference; this document is the execution plan)
**Snapshot:** August 23, 2026
**Constraints:** solo developer, part-time (nights/weekends), building with Claude Code; running costs ~$0–20/mo until real traffic; monetization undecided but must stay possible.

> **Positioning:** Deckwarden is a multi-TCG deck lab. Version 1 promises one thing and delivers it extremely well: **the fastest way from picking a Commander to a legal, shareable deck.** The long-game identity — explainable, evidence-backed recommendations in a market flooded with black-box AI deck builders — is built on top of that foundation, not instead of it.

---

## 1. Scope and Thesis

### What ships, in what order

| Phase | Game | Why this order |
| --- | --- | --- |
| v1 (M0–M3) | **MTG Commander** | Free, high-quality, legally clean data (Scryfall, Commander Spellbook, Topdeck.gg) makes it the cheapest place to prove the entire platform. Biggest audience and SEO surface. |
| M4 | **One Piece** | Fragmented tool market with no dominant "Moxfield of One Piece" — a real opening. Community data sources exist; legality (banned pairs, dated restrictions) is exactly what our data model is built for. |
| M5 | **Azuki** (option, not promise) | ~200 total cards today, near-zero third-party tooling, community-friendly leadership. Contingent on permission outreach (started early, in M2). If blessed, Deckwarden becomes the default site for an entire game. |

The multi-game bet is protected from day one by the **game adapter architecture** (§3): One Piece and Azuki are new adapter modules and data sources, not rewrites. An OPTCG adapter *stub* is written during M0 purely to keep MTG assumptions from leaking into the core interface.

### v1 non-goals

Everything on this list is deliberately out until the builder has proven retention (tracked in [LATER.md](LATER.md)): comments/moderation, full collection manager UI, price-history charts, playtester beyond a sample-hand widget, marketplace, proxy generator, tournament organizer, AI chat interface, other MTG formats, native mobile apps.

### The cold-start rule

"See what performs" is the plan's biggest product risk: at launch there is no deck corpus. The rule is **never render an empty or faked shelf**. Commander hub pages v1 are scoped to signals that are honestly good with zero users:

- Popular staples for the commander's color identity, ranked by Scryfall's `edhrec_rank` field (a free, legal popularity signal included in bulk data)
- Complete and near-complete combos from Commander Spellbook (MIT-licensed)
- Curve/role templates and budget figures computed from card data

That page is genuinely useful and SEO-indexable on day one. Tournament evidence (Topdeck.gg) upgrades hubs in M3. Community deck shelves appear only when community decks exist.

---

## 2. Stack

One pick per slot. Total infrastructure cost: **$0/month** — the domain (~$60–70/yr at Porkbun) is the most expensive component of the entire system. (2026-10-23: **$20/month** since the owner moved Vercel to Pro; see Hosting below.)

| Slot | Pick | Why |
| --- | --- | --- |
| Framework | **Next.js (App Router) + TypeScript strict** | Most-trodden path = least-hallucinated agent code. Server components for read pages (SEO), plain route handlers + zod for APIs. No tRPC — route handlers are curl-testable and portable. Keep caching explicit; App Router caching is the #1 agent-confusion zone. |
| UI | **Tailwind v4 + shadcn/ui** | Agent-fluent; components live in-repo so they can be edited, not fought. |
| Database | **Postgres on Neon (free tier)** | Chosen over Supabase: Supabase free **pauses the project after 7 idle days** — fatal for a part-time site discovered by a stranger mid-hiatus. Neon scales to zero but auto-wakes (~0.5–1s cold start, acceptable). The **~0.5GB free ceiling is a named design constraint** — see the size budget in §4. Keep `pg_dump` portability regardless. **Since 2026-11-15 the project is on Neon's paid Launch plan (the owner's move; recorded at the docs truth-up of 2026-12-07, LATER row 96).** This row's choice and its constraint are left as written: whether the ~0.5GB ceiling stays a design constraint on a plan that bills storage instead of capping it is the owner's open call. |
| ORM | **Drizzle** | SQL-first fits this project: FTS, pg_trgm, JSONB containment, staging-table merges. No engine binary (serverless-friendly). Rule: every `drizzle-kit generate` migration gets eyeballed before applying. |
| Auth | **Better Auth**, Discord + Google OAuth only | Auth.js v5 spent years in beta-limbo with docs that don't match reality — the worst environment for agent-generated code. Better Auth owns its tables in our Postgres (needed for the anonymous-deck claim flow, zero lock-in). OAuth-only means **no email provider exists in v1 at all** — no password reset, no verification service, one less thing to run. Discord is the natural login for TCG players. |
| Search | **Postgres FTS + pg_trgm** (both on Neon) | ~35k oracle cards do not justify a search service to babysit. `tsvector` generated column for rules text, trigram GIN on normalized names for typo-tolerant autocomplete. Name normalization lives in app code (shared by ingest, search, and import parsing). Meilisearch is a LATER upgrade only if proven needed. |
| Card images | **Hotlink Scryfall CDN, bypass Vercel's image optimizer** | Scryfall permits hotlinking and already serves correctly-sized variants; run `<img>`/`next/image unoptimized` because Vercel meters image transformations (Hobby's quota died fast on 100-card grid pages; Pro bills each one). Image URLs are **derived from the card ID** (documented CDN pattern), so the DB stores almost nothing. Cloudflare R2 (10GB free, zero egress) enters for OP/Azuki images and later self-hosting. Attribution rules: never crop the artist/© line; `art_crop` usage requires artist + © shown in the same interface. |
| Ingestion runner | **GitHub Actions, nightly** (public repo = free minutes) | Not Vercel cron (Hobby: 2 jobs, daily-only, imprecise, serverless duration limits are wrong for streaming hundreds of MB into remote Postgres). GH Actions: 6h limit, secrets, failure emails. **Gotcha engineered around:** scheduled workflows auto-disable after 60 days without repo activity — the workflow includes a keepalive commit step. The same nightly job runs a `pg_dump` of user tables to R2 (decks are the one unrecoverable asset). |
| Hosting | **Vercel Pro since 2026-10-23; Hetzner + Coolify (€32.49–62.99/mo in Ashburn, beside Neon) stays the exit** | Hobby's terms were **non-commercial**, so the plan was Pro or the VPS the moment an affiliate link shipped; the owner took Pro on 2026-10-23. Pro is $20/month for one deploying seat plus $20 of usage credit; usage past the credit is metered on demand (ISR writes, for example, are $4 per 1M units in iad1) up to the Spend Management budget, and commercial use is allowed, so affiliate links may ship on Vercel. Portability stays enforced from day one: no Vercel-proprietary SDKs (KV/Blob/Postgres), `output: 'standalone'` in next.config, `@vercel/og` is fine (it's satori, runs anywhere). The Hetzner+Coolify runbook is written and rehearsed locally (2026-10-24, `EXIT-RUNBOOK.md`); the migration is one weekend. |
| Observability | **Sentry (free dev tier) + Cloudflare Web Analytics (free)** | Errors you hear about + privacy-friendly traffic numbers, both $0. (2026-10-23: the owner confirmed Cloudflare Web Analytics. Wired since the commit after 786520b, 2026-10-24, LATER row 313: Cloudflare's JS snippet in the root layout, since the DNS records are DNS-only and Cloudflare cannot inject it; the CSP names its two hosts, and /privacy says what it counts. Cookieless, with no custom events.) |
| Tooling | pnpm, Node 22 LTS, Vitest, a handful of Playwright smokes, ESLint + Prettier | Single repo, no monorepo tooling. `pnpm check` (typecheck + lint + test) is the agent's self-verification loop; CI runs the same command. |

### Working agreement with Claude Code (goes in the repo's CLAUDE.md at P0.1)

- One work package per session; a package ends **deployed and `pnpm check`-green** or it isn't done. Never leave main broken — next session must start with a win available.
- Anything out of scope goes to `LATER.md` without discussion.
- Portability rules (above) are non-negotiable in review.
- All Scryfall requests send a real `User-Agent` (e.g. `Deckwarden/1.0`) and `Accept` header — generic agents get 403'd.

---

## 3. Architecture

One Next.js app, one Postgres, one nightly job. No microservices, no queues, no Redis until a measured problem demands them.

```
deckwarden/
├── src/
│   ├── app/                    # routes: pages (RSC) + api route handlers
│   ├── db/schema.ts            # Drizzle schema — every §4 decision lives here
│   ├── lib/
│   │   ├── games/
│   │   │   ├── types.ts        # the adapter contract (Appendix B)
│   │   │   ├── registry.ts
│   │   │   ├── mtg/            # full adapter: validate/analyze/searchFields/parse
│   │   │   └── optcg/          # typed STUB in M0 (interface fire drill), real in M4
│   │   ├── cards/normalize.ts  # ONE name-normalization fn shared by ingest/search/import
│   │   └── search/translate.ts # SearchFieldDef -> SQL (whitelisted targets only)
│   └── components/
├── scripts/ingest/             # scryfall.ts, spellbook.ts, (M4: punk-records.ts, M3: topdeck.ts)
├── data/                       # hand-maintained overlays (e.g. optcg legalities.json)
└── .github/workflows/          # ci.yml, nightly-ingest.yml (with keepalive + backup steps)
```

**Adapter pattern (the load-bearing decision).** Each game is a pure-function module implementing a shared interface (full TypeScript sketch in Appendix B):

- `validate(deck, cards)` → issues; `analyze(deck, cards)` → declarative analytics blocks. **Pure, no IO** — the same functions run client-side in the editor for instant feedback and server-side on save.
- `searchFields` → declarative filter definitions with an explicit index contract; core translates them to SQL from whitelisted targets (no injection surface, no per-game query code).
- `parseDecklist`/`serializeDecklist`, display config (mana pips vs DON, "Commander" vs "Leader"), zone/format definitions.
- Game-exclusive services (Spellbook combos, Topdeck tournaments) live behind optional `capabilities` — never in the required interface.

Analytics are **data, not components**: adapters emit histogram/breakdown/stat/table blocks and the core renders them generically. Azuki's weird dashboard becomes new data, not a new UI framework.

---

## 4. Data Model

Full SQL sketches in Appendix A. The decisions that matter:

**Identity vs printing.** `card_identities` = the gameplay object (name, cost, colors, rules); `card_printings` = physical versions (set, collector number, rarity, finishes, prices). Decks reference identities; a nullable `printing_id` on deck rows records a chosen alt-art. Alternate art can never become a phantom second card.

**Lean rows — the 0.5GB budget is a design input.**
- **No raw Scryfall JSON stored.** Bulk files are re-downloadable; the DB stores only what queries touch.
- **No image URLs stored for MTG.** Derived from the printing ID via Scryfall's CDN pattern; a nullable `image_override` holds the rare mismatches (ingest verifies).
- English printings only; art-series layouts skipped. **Token layouts are ingested since DECK-TOKENS (2026-10-24, the owner's ask: a Tokens list outside the 100)** as the token catalog: tokens, double-faced tokens, emblems and game pieces such as The Monarch, marked by a sparse `attrs.is_token` (no column, so no migration) and never leader candidates; World Championship and minigame inserts and checklists stay out. About 1,100 identities and 3,300 printings (~3 MB). Cards carry `attrs.tokens`, the catalog objects Scryfall's `all_parts` links them to. Every deck-card query excludes the catalog (`src/lib/cards/tokens-sql.ts`); `DECK-TOKENS-session-prompt.md` has the census and the measurements. **Since TOKEN-FILL (2026-10-24, the owner's ask: the list fills itself)** the Tokens section also shows the tokens the deck's cards make, derived from those links wherever the deck is read (the editor's state; the share page's server batch, one statement) and never written to `deck_cards`; the owner's per-token Hide is `decks.hidden_tokens text[]` (migration `0020`, NULL when none), a setting saved through its own PATCH body that never moves `updated_at`, never copied on fork.
- **Current prices only** as JSONB on the printing (Scryfall refreshes ~daily: usd/usd_foil/usd_etched/eur/eur_foil). A per-printing-per-day history table is dead on arrival (~300k rows/day). Price *trends* are a LATER feature via a weekly or deck-referenced-only side table.
- Budget: ~35k identities (~110MB with tsvector + GIN) + printings at lean width (~75–120MB + slim indexes) ≈ **250–350MB total**. Nightly `pg_database_size()` is logged with an alert threshold at ~350MB.

**Search filterability — three tiers, enforced by the adapter's `searchFields`:**
1. Promoted real columns for hot cross-game filters: `primary_type`, `cost_value`, `colors_mask`, `ci_mask` (bitmasks: W1 U2 B4 R8 G16 C32), `cheapest_usd`, `popularity` (= `edhrec_rank` for MTG). Ordinary btree indexes. Color-identity fit is `(ci_mask & ~commanderCi) = 0` — a cheap post-filter at 35k rows.
2. One GIN `jsonb_path_ops` index covers all set-membership filters (`attrs @> '{"keywords":["Flying"]}'`, traits, etc.).
3. Expression indexes added per-game only when a numeric JSONB filter proves hot. Ingest **pre-normalizes** numerics (`power` "*" → also store `power_num`; OP counter "2000" → int) so SQL never casts dirty strings.

**Dated legality, exceptions only.** Formats carry a `default_legality`; the `legalities` table stores only exceptions as validity intervals (`effective_from` / `effective_to NULL = current`). Current legality is one partial-index lookup; "was this deck legal on date D" is an interval query. Sources only publish *current* state, so history is built by **diffing at ingest**: on change, close the old row, insert the new one.
**Banned pairs are conditional rows**: `status='banned'` + `condition: {"type":"banned_with_leader","leaderIds":[...]}` — the core just fetches rows; only the game adapter interprets conditions. One Piece legality additionally gets a **hand-maintained overlay file in-repo** (`data/optcg/legalities.json`) as the authority, because community scrapers lag Bandai announcements and a wrong banned-pair is a credibility wound.

**Decks.** Live relational `deck_cards` (zone as adapter-validated text, `tags text[]` for user categories, optional printing) + **frozen JSONB snapshots** in `deck_versions` for history. Relational queries ("public decks containing X", hub aggregation) only ever need the current list; history never needs joins. `leader_ids uuid[]` denorm + GIN index powers "decks for commander X". Denormalized like counts. Likes/bookmarks are one small table each.

**Guest building = server-side anonymous decks.** `user_id NULL` + a `claim_token` returned once and held in the visitor's localStorage (plus a local "your decks" index). Share links, autosave, and claim-on-first-OAuth (`POST /api/decks/claim` with stored tokens) all fall out naturally, and there is **exactly one deck code path forever**. localStorage-as-deck-store is explicitly rejected — it collides with share links and turns claiming into a data migration. Cost: anonymous spam surface → `created_ip`, rate limits, and a purge policy (empty anon decks after 30 days, untouched anon decks after 12 months).

**Combos.** `combos` + `combo_pieces` from Commander Spellbook (MIT-licensed, public API + official TS SDK). "One card away" is a two-line GROUP BY/HAVING query — this is what makes Combo Radar cheap (Appendix A).

---

## 5. Ingestion

**Scryfall (nightly, GitHub Actions).** Initial load and nightly refresh are the *same code path* — a full-bulk upsert with hash-skip. That makes the pipeline idempotent and **self-healing**: a missed night or a bug is corrected by the next run, by construction. (Scryfall's newer `/cards/manifest` incremental endpoint is deliberately skipped in v1; adopt it only if job time or Neon compute hours become a measured problem.)

1. `GET /bulk-data` (custom User-Agent) → `default_cards` JSONL URL. Stream: fetch → gunzip → readline. O(1) memory.
2. Per line: filter (English; skip art-series layouts, and the token catalog's memorabilia/minigame inserts and checklists), map to identity + printing rows, pre-normalize attrs, compute `content_hash` over card fields **excluding prices**. Token links (`all_parts` → `attrs.tokens`) resolve after the stream, because a link names a token printing that may not have streamed yet (DECK-TOKENS).
3. Batch ~1–2k rows into temp staging tables (per-row statements over public-net latency to Neon are unusable), then merge:
   - Card data: `INSERT … ON CONFLICT DO UPDATE … WHERE content_hash IS DISTINCT FROM excluded.content_hash` — unchanged cards cost nothing.
   - Prices: separate blind `UPDATE` (they change daily for most cards; never let them dirty the content hash).
4. Post-pass (set-based SQL): soft-delete rows not seen this run (never hard-delete — decks reference identities); recompute default printing per identity, `cheapest_usd`, `popularity`, `is_leader_candidate`; **diff legalities into dated rows**; sample-verify derived image URLs, write `image_override` on mismatch.
5. Bookkeeping: `pg_advisory_lock` around the run; one `ingest_runs` row with counts, duration, and `pg_database_size()` (the free-tier fuel gauge). (`/api/health` flagged price staleness > 48h until S1, 2026-10-18: the flag was public, uncached and read by nothing, so the route answers `{ ok, db }` only; a failed Scryfall step is the freshness signal — SECURITY-AUDIT-report.md L3.)

**Spoiler seasons.** Preview cards are ingested (spoiler brewing is a traffic spike worth catching) and flagged `is_preview`; the MTG adapter turns preview+not_legal into a `NOT_RELEASED` **warning**, not an error, and the legality differ skips preview cards so ban history never records spoiler flapping. Hotlinking means placeholder→final image swaps are automatic.

**Same skeleton, other sources** (each its own `scripts/ingest/*.ts` with staging+merge+`ingest_runs`):
- **Commander Spellbook** — weekly; combos + pieces mapped via oracle_id.
- **Topdeck.gg** — M3; respect 100 req/min; archive raw responses to R2; render the required visible credit + link wherever tournament data appears.
- **punk-records** (One Piece) — M4; re-ingest on release-tag change; hand-maintained legality overlay applied after.
- **Nightly backup** — `pg_dump` of user tables (users/decks/deck_cards/deck_versions/social) to R2 in the same workflow. Neon free's restore window is short; user decks are the one thing that can't be re-downloaded. Restore is **tested once** before any public link exists (M1.P1.8).

---

## 6. Milestones

Every package ≈ one focused Claude Code session (an evening). Every session ends deployed and `pnpm check`-green. Estimates assume ~2 sessions/week; "with life applied" multipliers already included in the calendar guesses.

### M0 — Foundation (6 packages, ~3–4 weeks)

*Exit: any Magic card findable in under a second, with printings, prices, and legality, on a deployed URL.*

| Pkg | Scope | Done when |
| --- | --- | --- |
| P0.1 | Scaffold: create-next-app (TS strict), Tailwind v4 + shadcn, ESLint/Prettier/Vitest, `pnpm check`, CI, Vercel deploy, `git init` this folder, CLAUDE.md with conventions + portability rules, LATER.md seeded | Hello-world deployed; CI green |
| P0.2 | Drizzle schema v1 (games/sets/formats/card_identities/card_printings/legalities/ingest_runs) + migrations + seeds (games, `commander` format); Neon wired | Clean migrate on fresh DB; seeds present |
| P0.3 | Scryfall streaming importer: fetch→gunzip→readline, mapping + normalization, staging+merge, content-hash skip, advisory lock, `ingest_runs` row | Full load completes; immediate re-run touches ~0 card rows |
| P0.4 | Post-pass + GH Action: default printing, cheapest_usd, popularity, legality differ, soft-delete sweep; nightly workflow + keepalive + user-table backup step | Two consecutive Action runs green with stable stats |
| P0.5 | Adapter interface + MTG adapter (formats/zones/searchFields/display) + **OPTCG typed stub** (the fire drill) + registry | Both adapters typecheck; core consumes only the interface |
| P0.6 | Card search API + pages: `/api/cards/search` (trgm name, FTS text, promoted-column + JSONB filters via SearchFieldDef translation), card page (image, printings, prices, legality), minimal browse UI | 10 canned searches correct; warm p95 < ~150ms |

### M1 — The Builder (8 packages, ~5–7 weeks)

*Exit: a stranger with a link can view a deck on their phone; a visitor can build a legal 100-card Commander deck by keyboard alone, without an account, and share it. This is the beta gate.*

| Pkg | Scope | Done when |
| --- | --- | --- |
| P1.1 | Deck model + API: decks/deck_cards migrations, anonymous create with claim_token, zod-validated CRUD, token-auth middleware, purge policy | curl-level CRUD + ownership tests pass |
| P1.2 | Editor shell + quick-add: three-pane layout, search box with full keyboard flow (arrows/enter, `4 Sol Ring` quantity syntax), optimistic add/remove/qty, debounced autosave | Build a real 100-card deck keyboard-only; no data loss on refresh |
| P1.3 | Views: text view grouped by type/tags with counts + mana pips; image grid on default printings; commander-zone treatment; group/sort toggles | Both views correct against a fixture deck |
| P1.4 | Validation: MTG `validate` (size, singleton + exemptions, color identity, banned, commander-zone rules incl. Partner) surfaced inline + panel; client-side live, revalidated on save | Fixture decks trigger every issue code |
| P1.5 | Analytics: `analyze` blocks (curve, color breakdown + mana sources, type breakdown, price stat) + the generic block renderer | Numbers match hand-computed fixtures |
| P1.6 | Import/export: tolerant paste parser (qty+name lines, Moxfield/Arena-ish formats, set-code noise), unresolved-line review UI, plain-text export | 10 real lists pasted from other sites round-trip |
| P1.7 | Share: `public_id` slug page (read-only, SSR, mobile-clean), visibility setting (public/unlisted/private), local "your decks" list for anonymous users, claim plumbing behind a flag | Incognito can view; edit requires token |
| P1.8 | **Public-link gate**: rate limiting + honeypot on anon writes, Sentry wired, legal/attribution/privacy pages, custom 404/500, favicon + meta/OG basics, contact link, mobile pass, backup restore **tested once** | Gate checklist 100% (below) |

**The gate (no public link before all of it):** decks durable (server-persisted + off-provider backup) · Scryfall/WotC attribution + unofficial-project disclaimer + privacy page live · share pages clean on mobile · anon-write rate limits · Sentry · 404/500 · contact route · fast read pages with no auth wall.

### M2 — Identity & Discovery (~8 packages, ~5–7 weeks) → public beta

*Exit: accounts, profiles, likable/bookmarkable public decks, commander hub pages that are honest and indexable, OG images that unfurl beautifully in Discord.*

- P2.1 Better Auth (Discord + Google) + anonymous-deck claim flow + account page
- P2.2 Profiles (username slug, avatar, public decks) + **deck folders with shareable folder URLs** (a known Moxfield gap, cheap here)
- P2.3 Likes + bookmarks + "recent public decks" rails (real data only — cold-start rule)
- P2.4 Commander hub v1a: leader index (browse by color/popularity) + hub shell — commander card, color-identity staples via `edhrec_rank`, curve/role template, budget tiers
- P2.5 Hub v1b: Spellbook ingestion + combos on hubs and card pages ("combos using this card")
- P2.6 SEO pass: sitemaps, structured data, canonical URLs, **auto-generated OG share images** (satori/@vercel/og: commander art + name + curve) for decks/hubs/cards
- P2.7 Sample-hand simulator (client-only: draw 7, mulligan, redraw) + deck notes field
- P2.8 Beta launch package: real home page, seeding checklist executed (§10), **permission emails sent to Bandai and Azuki Labs** (months of latency — start now), beta announced

### M3 — Intelligence v1 (~9 packages, ~6–8 weeks)

*Exit: the "explainable deck lab" identity is visible — every suggestion shows its evidence.*

- Recommendation engine core: deterministic candidate filter (legality/CI/budget/owned) + weighted ranking (edhrec_rank, curve fit, combo participation, co-occurrence once corpus exists) emitting an **evidence payload** (why, with what, how often, source, confidence)
- Recommendations panel in the builder (right pane), rendering evidence — never a bare "add this"
- Combo Radar panel: in-deck combos, one-card-away (with add button), CI-legal only
- Cut Coach: over-limit ranking with explicit tradeoff text
- Deck versioning (named versions, card-by-card diff, restore) + forks with credit and upstream-diff
- Topdeck.gg ingestion → tournament results on hubs (credit + link rendered), "seen in top-X lists" as a ranking signal
- Collection import v1: ManaBox CSV (it carries Scryfall IDs — exact-printing matching; competitors' importers are notoriously buggy, do it cleanly) + Moxfield CSV → owned badges in builder + "you own N/100 of this deck, missing cost $Y"
- Optional, feature-flagged: natural-language search → structured filters via Claude API (costs money; ship only behind a flag)

### M4 — One Piece (~7–9 packages, ~6–8 weeks)

- Data: punk-records (static versioned JSON) as primary, optcgapi.com as cross-check; card images mirrored to R2; **honest gray-zone statement**: no official API exists, every OP fan site self-hosts scraped data under disclaimers; Bandai's 2026 IP enforcement targeted physical counterfeits, not fan sites; posture = disclaimers, no paywalling card content, immediate takedown compliance, permission email already sent in M2
- OPTCG adapter for real: leader/main zones, 50+1 size, 4-copy limit, leader-color legality, **banned pairs via the conditional-legality rows** + hand-maintained overlay file
- OP dashboard: cost curve by DON, 1K/2K counter totals, no-counter count, blocker count, trigger density, searcher hit rates, character/event/stage ratios
- OP search fields + card pages + Leader hubs (cold-start rule applies); Limitless tournament API if key granted (they grant to public-facing projects)
- OP beta launch into the fragmented-market opening

### M5 — Azuki (option, ~4–6 packages)

Executed **only if** permission outreach lands (or an official data path appears). ~200 cards means manual data entry is one weekend. Adapter: Leader/Gate element matching, 50-card deck, IKZ curve, Gate Power distribution, response density. If image permission is denied: text-only or shelved without regret — it's an option, not a promise.

### Calendar honesty

M0+M1 ≈ **2.5–3 months** of part-time work to a shareable beta link. M2 lands the public beta around month 4–5; M3 by month 7–8; One Piece by year one. That is the real price, and it's fine — the milestone contract (always deployed, always green, next session starts with a win) is what keeps a part-time project alive, not optimistic estimates.

---

## 6b. R-series — Redesign packages (added 2026-09-08)

The visual redesign runs as its own numbered packages, governed by [REDESIGN.md](REDESIGN.md) (the contract for these packages) under the same session protocol as Pn.m packages: one package per session, deployed and `pnpm check`-green or not done, out-of-scope items to LATER.md with a trigger. They start after P4.7 reports and interleave with whichever numbered package fires next (the /l/ deck shelves, M5, or another beta-response round) — one session is still one package.

| Package | Deliverable | Done when |
|---|---|---|
| R1a Foundation | tokens (dark default, light, system), one token source shared with OG, `data-game` accent, real Base UI primitives via `shadcn add`, lucide icons, `.don-cost` chip, motion policy | both themes readable on editor / hubs / share / OG; no theme flash; dialogs trap focus |
| R1b Shell | site header + `(site)` route group, `CardImage`, `EmptyState`, type scale and container widths | every non-editor route shows the header; ISR routes still static; pinned copy intact |
| R3 Desktop builder | header hierarchy, search state machine + thumbnails, sticky headers, One Piece badges, Tabs, Warden-approves moment, completion ring, add toast with Undo, `?` shortcut sheet | keyboard flow unchanged; first edit still creates exactly one deck; appearance never marks dirty |
| R2 Deck artwork | art resolver + `/api/cards/[id]/art`, `capabilities.ambientArt` (MTG only until Bandai answers), color-identity fallback, background preference | artwork edge cases pass; stale requests never win; saves unaffected |
| R5a Public surfaces I | equal two-game homepage with real leader shelves, deck tiles, identity strip, `ColorChip`, index image view | seo-smoke green after the hero pin update; hubs-smoke green |
| R5b Public surfaces II | gradient/art headers on hubs and deck pages, `/c/` build CTA (fires LATER row 63), hover previews, Warden 404/empty states, account sections | all hub and posture smoke pins intact; private data still gated |
| R4 Responsive builder | `wide:` three panes, tablet tools drawer, phone Deck / Search / Tools tabs, card sheet, keyboard-safe drawers | repeated adds on a phone without tab switching; state survives tab changes; no deck created by tab changes |
| R6 Polish + accessibility | skeletons, analytics grow-in, dealt sample hand, audit at five widths in both themes | motion, focus, contrast, touch-target, and performance checks pass |

**Status (2026-09-12): the R-series is complete — R1a `8f69064` → R1b `d0b25de` → R3 `d05a957` → R2 `096df3b` → R5a `02b4b6a` → R5b `15fa66f` → R4 `e77ff0f` → R6 `fe0fa40`; `REDESIGN.md` §6 is the record.** Sanctioned by §10's brand hook (dark default, per-game accent, the Warden persona, shield-and-card mark). Fires LATER row 47 (R1a) and row 63 (R5b); does not fire row 62. One Piece ambient art stays off until Bandai answers (owner decision 2026-09-08). Hard rules unchanged: attribution, no image optimizer, no stored image URLs, the cold-start rule, keyboard-first.

## 6c. W-series — Wave-2 packages (added 2026-09-19)

Wave 2 (the crest rebrand plus the owner's ten feature ideas) runs as its own numbered packages, governed by [WAVE2.md](WAVE2.md) (the owner-approved contract, landed 2026-09-19) under the same session protocol as Pn.m and Rn packages: one package per session, deployed and `pnpm check`-green or not done, out-of-scope items to LATER.md with a trigger. The standing P2.9 / P4.7 beta-response triggers keep their priority — a warm signal gets its own session, never a slice of a W-session.

| Package | Deliverable | Done when |
|---|---|---|
| W1 Brand foundation | crest token re-key (forest green / gold / charcoal / ivory, dark default), vector crest + shield `BrandMark`, favicon, Literata wordmark + titles, gold hairline on primary buttons | both themes readable everywhere; indigo gone from `src/` outside OG code reserved for W2; ISR routes still `●`; pinned copy intact |
| W2 Brand completion | OG wordmark + Literata TTF for satori, `og.accentGeneric` → gold, `manifest.ts` + apple icon, `themeColor`, `SurfaceHeader` gold rule + generic gradient, both-theme contrast audit, the serif-modal-titles decision | every OG route returns the crest + serif wordmark (Inter fallback can never 500); audited text pairs ≥ 4.5:1 recorded; One Piece unfurls stay artless |
| W3 Account menu + deck quick actions | account dropdown (sections + Sign out), ⋯ and right-click deck actions (visibility radios, folder submenu, delete AlertDialog, Undo toast) | sign out works from any page; visibility is one click with Undo and no grid reorder; delete guarded; APIs unchanged |
| W4 Choose-commander flow | leader-zone Browse link via `display.leaderBrowse`, sessionStorage pick intent + hub "Use for" CTA island, `?leader=` applied only with matching intent + empty zone, `/commanders` `?q=` | fresh draft round-trips hub → seeded draft with zero deck rows; a saved deck returns to itself with Undo; crafted links change nothing; hub server HTML byte-identical |
| W5 Card-page printings + API | `GET /api/cards/[id]/printings`, gallery island (pin-to-hero, hover previews, `?printing=`, phone drawer), default-printing ingest fix (REC-1) | ≤ 100 slim rows in HTML; hero stays the LCP; ISR intact; Sol Ring's default becomes a regular printing with a USD price |
| W6 Editor printings | Collapsible printings in the card pane (fetch on first open), `setPrinting` as a real edit with Undo, ambient art + list image follow | choosing a printing autosaves and crossfades the art; reload keeps it; previewing never mints a deck |
| W7 Buy links | adapter `capabilities.buy` (MTG only), Mass Entry link builders + tests, Buy menus on share / editor / card pages, copy-list fallback, affiliate env var (stays empty on Hobby) | whole-deck / no-basics / missing-only links open pre-filled; no Deckwarden server calls TCGplayer; no `sponsored` rel with the env unset |
| W8a Precons data | `decks.kind` migration + `precon_products`, MTGJSON mapper + fixture, `ingest:precons` (deterministic `p_` ids, `source_hash`), `kind` guards (purge, backup, rails) | five spot checks correct; precons invisible in community rails; write routes 403; rerun idempotent; db growth < 6 MB |
| W8b Precons surfaces | `/precons` (static + client filter island), `GET /api/precons/[code]`, share-page precon meta + Start from this precon (draft seeding), hub precon shelf, nav + sitemap | a precon draft seeds 100 cards with zero POST; the first edit creates exactly one deck; Fork still requires sign-in |
| W9a Autofill engine + API | `gatherSignals` / `recommendForSnapshot` refactor, `RecommendMeta.autofill` (curve template + land plan, no role inference), pure `buildShell` + seeded RNG, `POST /api/decks/autofill` (writes nothing, own rate bucket) | 99 evidence-carrying picks that validate; same seed reproduces; budget shortfalls stated; partners yield 98 |
| W9b Review sheet + editor doors | autofill sheet (Dialog / Drawer), `applyListSwap` with Undo (Import inherits it), doors in the empty state + More menu, adapter-gated | apply = one edit + Undo; reroll never dirties; One Piece shows no door |
| W9c Doors: Surprise me · hub · combos | `GET /api/leaders/random`, Surprise me on `/decks/new` + home, hub "Start with a starter shell" (latched), With-your-commander combos + Add pieces + Build around | two rolls give two legal commanders with zero rows until accept; hub pinned CTA text/href untouched |
| W10 Tournaments v1 | `/tournaments` (force-dynamic) + `/tournaments/[id]` (ISR, noindex), hub internal event links kept beside the external ones, nav + sitemap index | renders from existing tables only; the hub smokes' external-URL pins stay green |

**Status:** progress is tracked in `WAVE2.md`'s tracker (tick per package with date + sha; deviations recorded beside the tick).

## 6d. X-series — Wave-3 packages (added 2026-09-27)

Wave 3 (the owner's seven ideas of 2026-09-27: getting into your account, finding things, starting from a combo) runs as its own numbered packages, governed by [WAVE3.md](WAVE3.md) (drafted from the owner's four answers, landed 2026-09-27 in `5b9fa59`) under the same session protocol as Pn.m, Rn and Wn packages: one package per session, deployed and `pnpm check`-green or not done, out-of-scope items to LATER.md with a trigger. The standing P2.9 / P4.7 beta-response triggers keep their priority — a warm signal gets its own session, never a slice of an X-session. The defaults in `WAVE3.md` section F stay open until the owner says otherwise. X3, X4 and X5 are reorderable at the owner's word; X4a and X5 need X2's autocomplete component.

| Package | Deliverable | Done when |
|---|---|---|
| X1 Account paths | My decks → `/account` for everyone (the nav reads no session), "On this browser" deck list under the sign-in buttons, the account menu's name row as a link to the top of `/account`, a validated `?next=` return path through `/account` for Like / Bookmark / Fork (REC-1), the three unused Better Auth token routes closed (REC-6) | a guest's My decks never dead-ends; a crafted `next` behaves like none; the claim runs before any return; the guest header stays router-free; the three token routes answer 404; route table unchanged |
| X2 Suggest endpoint + browse dropdowns | `src/lib/search/name-match.ts` (the one ranking contract), `GET /api/cards/suggest`, `ui/autocomplete.tsx`, the name-suggest island on `/commanders`, `/leaders` and `/cards`, the hub filter on the shared matcher (REC-3), `sort=best` (REC-2) | `WAVE3.md` D2's acceptance table row by row; one statement per request (two for near misses); the editor's search results byte-identical; both forms work without JavaScript; exactly one new `ƒ` route |
| X3 Combo doors | `loadComboByKey` + `GET /api/combos/[key]`, the hub's "Build around this combo" link, `?combo=` draft seeding (state only), pinned "Combo pieces" in the autofill sheet, "Suggest full list" on every editor combo row, smoke pins for the W9c page surfaces (REC-7) | the door opens a draft with zero `POST /api/decks` until Apply or a first edit; the pieces survive Apply with "Keep my N cards" unticked; a crafted `?combo=` seeds nothing and says so; `/c/` stays `●` with its pinned CTA untouched; One Piece shows no door |
| X4a Set filter + picker | a printing-scoped `FieldTarget` + the `set` search field (Magic only), the in-set printing and `sort=number` on the search API, `loadReleasedSets` + `GET /api/sets`, the Set group, chip and `?printing=` tile links on `/cards` | `/cards?set=blb` shows that set's cards in collector order, each in its in-set printing; responses without `set` byte-identical; upcoming and digital-only sets absent; the collector-number rule stated and pinned |
| X4b Sets page | `/sets` (static ISR with a client filter island — the `/precons` pattern), the Browse entry, the sitemap | every released set is a link in the server HTML; the page is `○`; the filter never touches the URL |
| X5 Change picture | `users.avatar` (jsonb, migration `0015`), the provider picture refreshed at sign-in, `PUT /api/profile/avatar`, `UserAvatar` in the header too, the pencil dialog (provider picture / Magic card art with its credit / initial), `username` in the client session + "Public profile ↗" (REC-5) | a chosen picture survives the next sign-in; card art never renders without its artist and © line; no image URL is stored; `/api/auth/update-user` still answers 404; no uploads |

**Status:** progress is tracked in `WAVE3.md`'s tracker (tick per package with date + sha; deviations recorded beside the tick).

## 6e. Y-series — Wave-4 packages (added 2026-10-01)

Wave 4 (the owner's direction of 2026-09-30: an explainable bracket advisor, then recommendations tailored to the deck's bracket and budget, then game statistics tied to deck versions, plus anything that makes the experience simpler) runs as its own numbered packages, governed by [WAVE4.md](WAVE4.md) (drafted from the owner's nine answers, landed 2026-09-30 in `76ccca6`) under the same session protocol as Pn.m, Rn, Wn and Xn packages: one package per session, deployed and `pnpm check`-green or not done, out-of-scope items to LATER.md with a trigger. The standing P2.9 / P4.7 beta-response triggers keep their priority — a warm signal gets its own session, never a slice of a Y-session. The defaults in `WAVE4.md` section F stay open until the owner says otherwise. Migrations `0016` (Y3a), `0017` (Y4b) and `0018` (Y9a) are applied **before** their push (generate → eyeball → the owner's yes → migrate → confirm). The announce point is after Y5.

| Package | Deliverable | Done when |
|---|---|---|
| Y1 Honest labels | decklist wording for every EDHREC-rank surface, "competitive" on Topdeck evidence, the Mana sources clamp to the commander's identity with a table hint, one inclusive budget vocabulary (Suggestions, Autofill, hub staples), "Open in editor" for an account owner on their share page and on `/account`, true Share-dialog lines | the phrase grep returns only the Meta Lens and comments; a mono-white deck's Mana sources list White and Colorless only; the visitor row byte-identical; route table unchanged |
| Y2a Honest first screen | the "Draft" save-slot state, "Keep this deck" for seeded drafts, progress (not problems) for an empty or short deck, the quiet first screen, Undo for removals | a fresh draft reads "Draft · Choose a commander · 100 to go"; a precon draft's Keep creates exactly one deck; the cards PUT returns the same issues; the `data-status` pins green |
| Y2b Start doors | Pick a commander · Paste a list · Start from a precon · Surprise me on the empty draft and `/decks/new`; `POST /api/recommendations` for drafts; the first-approval Share link | Paste a list is two clicks from home; Suggestions answer a seeded draft with zero deck rows; the zero-POST pins hold; the route table gains exactly that line |
| Y3a Bracket data | migration `0016` (combo tag + relevant), Game Changers via Scryfall, Tagger land-denial and extra-turn flags behind an override file with last-good fallback, the ruleset watch in the nightly | 53 identities carry `game_changer`; kept combos carry tags; freshness in stats; the Radar, Suggestions, Autofill and hub totals unchanged; the watch step green |
| Y3b Bracket engine | the adapter's `brackets` declaration, `src/lib/games/mtg/brackets.ts` (Spellbook's MIT ladder adjusted to Wizards' text), `loadCompleteCombos`, fixtures, the precon spread | WAVE4 D4's table and D11's fixtures pinned in Vitest; One Piece declares nothing; the spread recorded |
| Y4a Bracket line + Why sheet | `GET /api/combos/complete`, `BracketLine` on the legality line, the Why sheet (what the cards show, what the read assumes), the "approve" copy guard | a combo-seeded draft shows its combo with zero POSTs; the facts route MISS then HIT on prod; One Piece renders nothing; exactly one new route |
| Y4b Your target | migration `0017` (`decks.goals`), the goals PATCH (no `updated_at` bump), How it plays, Your target, the conflict callout | goals survive a reload for account and guest decks; a goals save leaves "recent" order alone; a visitor never sees the budget; One Piece answers 400 |
| Y5 At the table | the share page's bracket line, the "At the table" card, Copy for the table, the owner row and Copy menu, OG and tile chips (declared only) | the copy text pinned; the visitor row byte-identical; the owner row only for the owner; **announce point** |
| Y6a Goals in Suggestions | `applyGoals` (rank → goals → slice), hidden counts, impact flags, the saved budget | a target-2 fixture hides and counts every over-target card; with no target, impact flags only; `smoke:recommend` green |
| Y6b Goals in Autofill + Radar | the autofill body's goals, caps, skips and notes; the Radar's badges | goals absent → fixed-seed shells byte-identical; a target-2 shell reads "Bracket 1–2"; Radar membership unchanged |
| Y7a Swap Lab | Tagger function roles (whitelist + kill-switch), `POST /api/alternatives`, the Card tab's Alternatives | Sol Ring in mono-white offers mana rocks; the gold set's hit rate recorded; exactly one new route |
| Y7b Swap in place | "Swap…" on deck rows, "Swap in…" at 100/100, swaps on the conflict callout | the deck stays at 100; one Undo restores both cards; the `applyListSwap` pins green |
| Y8 Budget Twin | the total budget in goals, the "Fit my budget" sheet, the running total, one apply | a $300 fixture at $150 lands at or under it or says how close; unpriced cards disclosed |
| Y9a Journal core | migration `0018` (`deck_games`, `deck_versions.list_hash` + `kind`), `playableListHash`, played snapshots with their own allowance, the games routes, the Games dialog | two logs on an unchanged list → one played snapshot; Save version and Restore never blocked; deleting a deck or account removes its games; exactly two new routes |
| Y9b Log at the table | "Log a game" on the share page's owner row and `/account`, the quick log, opponents through X2's box, Undo | three taps on a phone; the visitor row untouched |
| Y10 Results | the record (W–L–D with the pod baseline), per-version rows, History's rows | fixture numbers pinned; a percentage only from 10 games; nothing public |

**Status:** progress is tracked in `WAVE4.md`'s tracker (tick per package with date + sha; deviations recorded beside the tick).

## 6f. U-series — Wave-5 packages (added 2026-10-12)

Wave 5 (the design lab of 2026-10-11, written up in `DESIGN-LAB.md` at `e766299`, then the owner's 22 answers of 2026-10-12: the editor reads as hierarchy, and the public surfaces stop reading as a template) runs as its own numbered packages, governed by [WAVE5.md](WAVE5.md) (landed 2026-10-12 in `9f437d1`) under the same session protocol as Pn.m, Rn, Wn, Xn and Yn packages: one package per session, deployed and `pnpm check`-green or not done, out-of-scope items to LATER.md with a trigger. The standing P2.9 / P4.7 beta-response triggers keep their priority — a warm signal gets its own session, never a slice of a U-session. The defaults in `WAVE5.md` section F stay open until the owner says otherwise. No package adds a migration, a route, a dependency, a URL or a nav label; every package's acceptance includes an empty `pnpm build` route-table diff. The owner reviews the editor after U4b and the public surfaces after U6; neither is an announce point.

| Package | Deliverable | Done when |
|---|---|---|
| U1 Controls recipe + edge token | step 0 (this section, the CLAUDE.md line, the REDESIGN.md Wave-5 addendum, LATER rows from 205); `--border-control` (foreground at 55 % light / 40 % dark) in a third `:root` / `.dark` pair mirrored in `tokens.ts`; Button = the lab's D quiet rows with A's states (a named 120 ms transition, `tabular-nums`, `aria-busy`, `aria-disabled`, `aria-expanded` parity, the destructive hover stepped down); Input, Select and the Segmented container on the edge; the 28 px Segmented with 13 px labels; disabled with a reason | every outline edge ≥ 3:1 on page and card in both themes; the destructive label on hover ≥ 4.5:1; the 40 size-strip buttons ≥ 44 px at 390 with touch; the hairline and 44 px pins green; route table unchanged |
| U2 Motion tokens + own keyframes + the press | four `linear()` curves, `dw-in` / `dw-out` replacing tw-animate's `enter` / `exit`, the scale press with the hover color held, drawer and toast at 400 ms, popups at 250, the reduced-motion exception (four slots), the save slot's cross-fade, toasts capped at two | the motion grep returns only `@theme`; no non-composited animation in the editor trace; the five re-pinned test files and `tokens.test.ts` green |
| U8 Type ladder + shell a11y | the `.type-*` ladder (size, leading and tracking set together), the Warden line at 13 / 500, a skip link, `aria-current` in the nav, the eased theme change, the hub hero card's tinted shadow | no bare `tracking-*` on a heading; the skip link is the first focusable; `aria-current` on the open item; first paint never animates the theme |
| U3a Desktop deck pane: the bones | fixed header slots, the Skeleton leader box, the two-line status slot, group headers to space with bold counts, qty at 14 px, pips at 0.8em, one controls row, `<main>`, `content-visibility`, the leader image's priority and preload | CLS under 0.01 desktop and mobile; LCP under 1.0 s on the lab's throttle; two control heights; "Deck · 34" and every `aria-label` unchanged |
| U3b Desktop deck pane: the materials | `--chrome` (88 % + blur) on the four chrome sites with solid fallbacks under reduced transparency and more contrast, the stuck-gated scroll edge, the raised leader card with its facts beside it | the hairline under a stuck header gone and the gradient only while stuck; the fallbacks return the solid strip; the name never collapses at 1200 |
| U4a Phone Deck tab | one header row (plus the draft row), Appearance into More on phones, one count, the leader at 45 % with its facts, one controls row with a Group · Sort popover | at 390 with touch: about 56 px of chrome before the deck, one count, 0 targets under 44 px; the moved More pin green |
| U4b Phone card sheet + Tools strip | the three-point sheet (non-modal at peek and half), re-target in place, the release easing split by swipe, the Tools pane as one Tabs strip (named split U4c if it overflows) | `WAVE5.md` D5's measured numbers; the re-grab and the modal flip recorded from a real phone; the "Suggestions" and "Cuts" pins green; **owner review: the editor** |
| U7a Indexes + tiles | image grids by default on `/commanders` and `/leaders`, "Build a deck" on `/leaders`, 96 px full-card tiles in two columns | the grid in the server HTML with rank and identity; a stored "list" still renders the list; the tile's link count, strip and ♥ unchanged |
| U5 Home B | the split hero (one CTA, the 15-word sentence, three real cards), the Magic shelf, the One Piece field, the rails on the 96 px tiles, the capabilities list, the mini outro; "Open beta" retired | the pins (the H1, the two literal links, ♥, Surprise me, the description) in the server HTML; zero uppercase section labels; Gate 5 at 1280×800; no overflow at 390 |
| U6 Share B | two heading levels, the 280 px band with the overlapping card, two-line metas, Notes at reading width, the stacked type bar | the heading tree by role and level; Lighthouse a11y 100; the visitor row byte-identical; **owner review: the public surfaces** |
| U7b Hubs + long lists | one explainer per hub, staples 25 + Show all, printings 24 + Show all, `/precons` and `/sets` year strips with older years folded | the ISR HTML still carries every row; the hub and SEO smoke strings byte-identical; `/precons` under 6,000 px and `/sets` under 5,000 at 390 |
| U9 Copy policy | the dash and middle-dot pass over existing copy (never data, never the `<title>` shapes), each pinned string moved with its test and smoke regex | the census re-run: em and en dashes in copy 0, at most one middle dot a line; the `<title>` shapes and every data field byte-identical |
| U10a Form primitives | hand-copied Field, Input, Textarea, Checkbox, Table and Spinner on the 12 hand-rolled input sites | the hand-rolled input grep returns none; every form's RTL green; the edge token on every field |
| U10b Stepper + Chip | ButtonGroup for the row stepper; one `Chip` with two shapes | the stepper pins green; the chip grep shows two shapes only |

**Status (2026-10-16): Wave 5 is complete — U1 `27d3631` → U2 `95ea360` → U8 `948cb0a` → U3a `ed8991f` → U3b `9a4a9e2` → U4a `cdf0b5f` → U4b `36340df` → U7a `16d4159` → U5 `8e80f85` → U6 `58cc253` → U7b `8b8ddc0` → U9 `49a07aa` → U10a `540ad26` → U10b `8c62acd`; `WAVE5.md`'s tracker holds each tick with its deviations, `REDESIGN.md`'s Wave-5 addendum the decisions.** The next package is whichever the owner names: the standing P2.9 / P4.7 rounds (the r/EDH post is the owner's) keep their priority.

## 7. Feature Additions Beyond the Original Doc

Adoption- and ease-of-use-focused additions, each slotted into a milestone above:

| Feature | Why it matters | Lands |
| --- | --- | --- |
| **Guest building + claim-on-signup** | People arrive from Reddit/Discord with a list in their clipboard; signup walls kill them. Server-side anon decks make "try it now" real. | M1 |
| **Auto OG share images** | Deck links that unfurl with commander art + curve in Discord/Twitter are the viral loop for deck sites. | M2 |
| **Discord OAuth** | The audience lives on Discord; lowest-friction login that exists for them. | M2 |
| **Clean ManaBox CSV import** | ManaBox is how paper players digitize collections; its CSV carries Scryfall IDs, and incumbents' importers are buggy. Cheap differentiation. | M3 |
| **Sample-hand widget** | Cheap, beloved, demo-able; pulled far forward from the original doc's Phase 3. | M2 |
| **SEO as a feature** | SSR card/commander/combo pages + sitemaps + structured data is how EDHREC/Moxfield get found. Free traffic compounding from day one. | M0–M2 |
| **Spoiler-season support** | Preview-card brewing is when TCG traffic spikes; pipeline supports it natively. | M0 |
| **Shareable deck folders** | Known Moxfield gap, loudly requested, one table + one page here. | M2 |
| **Keyboard-first quick-add** | The single interaction that makes Moxfield feel fast; it is the flagship editor experience, specified concretely (`4 Sol Ring`, arrows/enter, optimistic, undo). | M1 |
| **Mobile-first share pages** | Deck *browsing* is mobile-majority even when building isn't; both incumbents are weak here. | M1 |
| **Explainable recommendations** | The 2025–26 wave of AI deck builders is black-box; every Deckwarden suggestion shows evidence, source, and confidence. | M3 |
| **PWA / offline deck viewing** | Paper events have terrible wifi. | LATER |
| **Email digest ("3 new cards fit your decks")** | Retention hook; needs an email provider, so deferred. | LATER |
| **Collection manager UI** | Moxfield's known weak spot — but a big surface; the schema and the import landed together in M3 (P3.7, 2026-09-02: the "schema ready from M1" this row once claimed had never been written), a read-only page of the collection followed on 2026-11-25 (COLLECTION-PAGE, `/collection`), and the full UI (editing, add buttons, public collections) waits until the editor has proven retention. | post-M5 |

---

## 8. Legal & Monetization Guardrails

- **Scryfall terms**: card data and prices must remain visible to anonymous users — **no paywalling card data, ever**. Any future premium tier gates *site features* (deck slots, folders, advanced analytics), never card data/prices. This is decided now so nothing needs re-architecting.
- **Attribution**: Scryfall credited on card pages + legal page; artist/© never cropped; art_crop only with artist + © displayed. Wizards' Fan Content Policy notice + "unofficial, not endorsed" disclaimers in the footer. Topdeck.gg visible credit + link wherever tournament data appears.
- **Monetization path that needs no closed API** (when the user decides to switch it on): prices displayed from Scryfall bulk (TCGplayer USD / Cardmarket EUR, daily) + **TCGplayer affiliate via impact.com** (first-click, whole-cart, ~3.5%, no API key required — their API is frozen to new developers, the affiliate program is not) + Card Kingdom partner-URL integration by direct contact. Buy-link URL structure keeps `partner=` params possible from day one. Reminder: first affiliate dollar triggers the Vercel Hobby → Pro/VPS move (non-commercial clause).
- **One Piece**: no official API or fan-content policy exists; the entire ecosystem operates on disclaimed self-hosted data. The plan states this risk honestly rather than pretending an authorized path exists: use community datasets (not our own scraper against Bandai), keep takedown-compliance posture, send a permission request anyway (M2).
- **Azuki**: official app ToS bars bots/scrapers; the path is permission (leadership actively promotes community tools — the CEO boosted a fan simulator) or manual entry of a tiny card pool. Outreach email in M2; M5 stays contingent.
- ToS + privacy pages before any public link (M1.8): OAuth emails stored, Sentry, analytics — say so plainly.

---

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| **Part-time attrition** — the project quietly dies at 60% of M1; the wishlist doc is a liability as much as an asset | The package table is the contract: every session ends deployed + green; scope leaks go to LATER.md without discussion; M1.8 is the only launch criterion; never leave main broken |
| **Cold start hollows the promise** — "see what performs" with zero corpus; empty SEO pages bounce forever | Hub v1 scoped to honestly-good free signals (edhrec_rank staples, Spellbook combos, prices); builder + share links are the retention product while hubs mature; Topdeck upgrades hubs in M3; never render empty shelves |
| **Upstream/ToS fragility** — Scryfall policy shifts, punk-records is one volunteer's scraper, Bandai/Azuki permission may never come | Everything enters through swappable `scripts/ingest/*` + adapters; raw source snapshots archived to R2 each run; OP legality is a hand-maintained overlay so correctness never depends on a lagging scraper; Azuki is an option, not a promise; monetize tools, never card data |
| **Free-tier ceilings hit silently** — Neon 0.5GB, Vercel non-commercial clause, GH scheduled workflows auto-disable after 60 idle days, Neon compute-hour caps, Vercel Hobby's ISR writes (200K units per 30 days) | Size budget is a design input (§4) with nightly `pg_database_size()` alert at ~350MB; keepalive step in the workflow; portability rules from P0.1; written Hetzner+Coolify runbook executed at first affiliate dollar or first overage email. (2026-10-18 amendment: one crawler sweep of the sitemap on 2026-10-11 cost ~210K ISR write units, and every deployment starts its own empty ISR cache; card pages and the card, hub and leader previews left ISR for CDN caching that day, so a sweep costs ~36K; LATER.md rows 279–281 carry the VPS note, the hubs and the prefetch watch.) (2026-10-23 amendment: Vercel is on Pro, so the non-commercial clause and the ISR write ceiling no longer bind. Usage past the $20 monthly credit is billed instead of stopped, so this risk is now a bill: Spend Management's On-Demand Budget is the alert, with notifications at 50, 75 and 100%, and with Pause Production Deployments on, reaching it takes the site offline with a 503 until the project is resumed by hand. The exit runbook's trigger is the bill or the terms, not the first affiliate dollar.) (2026-10-24 amendment: the runbook is written and rehearsed locally, `EXIT-RUNBOOK.md`, and a box beside Neon in us-east-1 costs more than Pro at today's usage, its §7.8.) |
| **Moxfield-class expectations vs a v1 editor** — one laggy search or one lost deck is a permanent bounce among exactly the users who'd evangelize | Narrow-and-deep: sub-150ms search, bulletproof autosave, keyboard flow, excellent share pages; leader-first hubs differentiate instead of chasing feature breadth; v1 positioned as "fastest commander-to-legal-deck," which this scope actually delivers |

---

## 10. Launch Playbook

**Domain & DNS.** deckwarden.gg stays registered at Porkbun. Move nameservers to Cloudflare (free): gives Web Analytics, R2 in the same console, and flexible DNS. Point the apex + `www` at Vercel per their DNS instructions. Porkbun's free email forwarding gives `contact@deckwarden.gg` → personal inbox (the M1.8 contact link).

**Brand hook.** "The Warden" is a usable persona: the legality checker ("The Warden approves this deck" ✓), the coach voice on recommendations, the mascot for the OG images and 404 page. Shield-and-card mark; dark mode default. Consistent master brand with a per-game accent color, per the original doc's game switcher.

**Seeding the empty site (M2.8 checklist).**
- 10–15 owner-written "featured brew" decks with real primers across popular commanders — the first shelf content
- "Import your Moxfield deck in 10 seconds" as the beta call-to-action (the paste importer is the hook)
- Soft-launch to 2–3 Commander Discords and r/EDH's self-promo lane with a genuinely useful hub page, not a bare landing page
- Ask 3–5 friends to build decks live and watch them (the cheapest usability lab that exists)
- Every share link is marketing: the OG image does the selling

**Beta invariant.** The site must be honestly useful to one person building one deck before any promotion — the gate in M1.8 is the definition of that.

---

## Appendix A — Schema Sketches (implement in Drizzle; SQL shown for review)

```sql
-- games(id smallint PK, code text UNIQUE, name text)            -- 'mtg','optcg','azuki'
-- sets(id int PK, game_id, code, name, released_at, set_type, UNIQUE(game_id, code))
-- formats(id smallint PK, game_id, code, name, default_legality text, UNIQUE(game_id, code))

CREATE TABLE card_identities (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id       smallint NOT NULL REFERENCES games,
  external_key  text NOT NULL,          -- mtg: scryfall oracle_id; optcg: 'OP01-001'; azuki: slug
  name          text NOT NULL,
  name_norm     text NOT NULL,          -- app-normalized: lower, deaccented, '//' faces folded
  slug          text,                   -- leader candidates only; hub URLs
  primary_type  text,                   -- 'Creature' / 'Character' / 'Entity'
  cost_value    smallint,               -- mana value / OP cost / IKZ
  colors_mask   smallint NOT NULL DEFAULT 0,   -- W1 U2 B4 R8 G16 C32 (OP reuses bits)
  ci_mask       smallint NOT NULL DEFAULT 0,   -- color identity
  is_leader_candidate boolean NOT NULL DEFAULT false,
  popularity    integer,                -- mtg: edhrec_rank (lower = more popular)
  cheapest_usd  numeric(10,2),          -- denorm, ingest post-pass
  is_preview    boolean NOT NULL DEFAULT false,
  is_removed    boolean NOT NULL DEFAULT false, -- soft delete; decks may reference
  attrs         jsonb NOT NULL DEFAULT '{}',   -- game-specific, pre-normalized numerics
  search_text   tsvector GENERATED ALWAYS AS (
                  to_tsvector('english', name || ' ' || coalesce(attrs->>'type_line','')
                    || ' ' || coalesce(attrs->>'oracle_text',''))) STORED,
  seen_at       timestamptz,
  UNIQUE (game_id, external_key)
);
CREATE INDEX ci_search_gin ON card_identities USING gin (search_text);
CREATE INDEX ci_name_trgm  ON card_identities USING gin (name_norm gin_trgm_ops);
CREATE INDEX ci_attrs_gin  ON card_identities USING gin (attrs jsonb_path_ops);
CREATE INDEX ci_browse     ON card_identities (game_id, primary_type, cost_value);
CREATE INDEX ci_leaders    ON card_identities (game_id, popularity) WHERE is_leader_candidate;
CREATE UNIQUE INDEX ci_slug ON card_identities (game_id, slug) WHERE slug IS NOT NULL;

CREATE TABLE card_printings (
  id               uuid PRIMARY KEY,    -- mtg: the scryfall card id itself
  card_identity_id uuid NOT NULL REFERENCES card_identities,
  game_id          smallint NOT NULL,   -- denorm
  set_id           int NOT NULL REFERENCES sets,
  collector_number text NOT NULL,
  rarity           text,
  finishes         text[] NOT NULL DEFAULT '{}',
  has_back         boolean NOT NULL DEFAULT false,
  image_override   jsonb,               -- NULL when the scryfall CDN URL pattern holds
  released_at      date,                -- denorm from set, "newest printing" sorts
  is_default       boolean NOT NULL DEFAULT false,
  prices           jsonb,               -- {"usd":"1.23","usd_foil":...} CURRENT only
  price_updated_at timestamptz,
  content_hash     text,                -- md5 of card fields EXCLUDING prices
  is_removed       boolean NOT NULL DEFAULT false,
  seen_at          timestamptz
);
CREATE INDEX cp_by_identity ON card_printings (card_identity_id, released_at DESC);
CREATE UNIQUE INDEX cp_default_one ON card_printings (card_identity_id) WHERE is_default;

CREATE TABLE legalities (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  format_id        smallint NOT NULL REFERENCES formats,
  card_identity_id uuid NOT NULL REFERENCES card_identities,
  status           text NOT NULL CHECK (status IN ('legal','banned','restricted','not_legal')),
  condition        jsonb,               -- NULL = unconditional.
                                        -- OP pair: {"type":"banned_with_leader","leaderIds":[...]}
  effective_from   date NOT NULL,
  effective_to     date,                -- NULL = currently in force
  source           text,                -- 'scryfall' | 'bandai:2026-07-01' | 'manual'
  note             text
);
CREATE INDEX leg_current ON legalities (format_id, card_identity_id) WHERE effective_to IS NULL;
CREATE UNIQUE INDEX leg_current_uncond ON legalities (format_id, card_identity_id)
  WHERE effective_to IS NULL AND condition IS NULL;

CREATE TABLE decks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id     text NOT NULL UNIQUE,           -- nanoid slug for URLs
  game_id       smallint NOT NULL,
  format_id     smallint NOT NULL,
  user_id       uuid REFERENCES users,          -- NULL = anonymous (guest-built)
  claim_token   uuid,                           -- in guest's localStorage; NULLed on claim
  created_ip    inet,                           -- anon spam control
  name          text NOT NULL DEFAULT 'Untitled',
  description   text,
  visibility    text NOT NULL DEFAULT 'unlisted'
                CHECK (visibility IN ('public','unlisted','private')),
  leader_ids    uuid[] NOT NULL DEFAULT '{}',   -- commander/leader zone denorm (2 = partners)
  ci_mask       smallint NOT NULL DEFAULT 0,
  forked_from_deck_id uuid REFERENCES decks,
  current_version int NOT NULL DEFAULT 0,
  likes_count   int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX decks_hub    ON decks USING gin (leader_ids);   -- "decks for commander X"
CREATE INDEX decks_browse ON decks (game_id, format_id, visibility, updated_at DESC);
CREATE INDEX decks_owner  ON decks (user_id, updated_at DESC);

CREATE TABLE deck_cards (
  deck_id          uuid NOT NULL REFERENCES decks ON DELETE CASCADE,
  zone             text NOT NULL,                -- adapter-defined: 'commander','main' / 'leader','main'
  card_identity_id uuid NOT NULL REFERENCES card_identities,
  quantity         smallint NOT NULL DEFAULT 1,
  printing_id      uuid REFERENCES card_printings,  -- NULL = default printing
  tags             text[] NOT NULL DEFAULT '{}',    -- user categories {'Ramp','Draw'}
  PRIMARY KEY (deck_id, zone, card_identity_id)
);
CREATE INDEX dc_by_card ON deck_cards (card_identity_id);    -- "public decks containing X"

CREATE TABLE deck_versions (                     -- M3 feature; provisioned now, no migration later
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deck_id    uuid NOT NULL REFERENCES decks ON DELETE CASCADE,
  version    int NOT NULL,
  note       text,
  cards      jsonb NOT NULL,                     -- frozen [{cardId, zone, qty, tags, printingId}]
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deck_id, version)
);

-- Small tables, same shapes throughout:
-- deck_likes(user_id, deck_id, PK both) · deck_bookmarks(same)
-- collections(user_id, printing_id, finish, quantity)      -- schema now, UI later
-- combos(id, external_id, piece_count, ci_mask, results text[], popularity)
-- combo_pieces(combo_id, card_identity_id, PK both; INDEX on card_identity_id)
-- ingest_runs(id, source, started_at, finished_at, status, stats jsonb)
```

Combo Radar's "one card away" — the query that justifies the model:

```sql
SELECT c.id
FROM combos c
JOIN combo_pieces p ON p.combo_id = c.id
WHERE p.card_identity_id = ANY($deckCardIds)
GROUP BY c.id, c.piece_count
HAVING count(*) >= c.piece_count - 1;
-- then post-filter: (c.ci_mask & ~$deckCiMask) = 0
```

---

## Appendix B — Game Adapter Contract (TypeScript sketch)

```ts
// src/lib/games/types.ts
export type GameId = 'mtg' | 'optcg' | 'azuki';

export interface ZoneDef {
  id: string;                        // 'commander' | 'main' | 'leader' | ...
  label: string;
  min: number; max: number | null;   // commander: 1..2 (partners); leader: 1..1
  countsTowardSize: boolean;
  defaultCopyLimit: number | null;   // null = adapter's copy-exemption logic decides (basics)
}

export interface FormatDef {
  code: string; label: string;
  zones: ZoneDef[];
  deckSize: { min: number; max: number | null };   // Commander 100/100; OP 50+leader
}

export interface LegalityEntry {
  status: 'legal' | 'banned' | 'restricted' | 'not_legal';
  condition?: { type: 'banned_with_leader'; leaderIds: string[] }
            | { type: string; [k: string]: unknown };
}

export interface CardData<A = Record<string, unknown>> {
  id: string; name: string;
  primaryType: string | null; costValue: number | null;
  colorsMask: number; ciMask: number;
  isLeaderCandidate: boolean; isPreview: boolean;
  cheapestUsd: number | null; popularity: number | null;
  attrs: A;                          // game-typed: MtgAttrs | OptcgAttrs | AzukiAttrs
  legality: LegalityEntry[];         // pre-filtered by core to the deck's format + date
}

export interface DeckEntry { cardId: string; qty: number; tags: string[]; printingId?: string }
export interface DeckSnapshot {
  gameId: GameId; formatCode: string; asOf?: string;   // ISO date for dated evaluation
  zones: Record<string, DeckEntry[]>;
}

export interface ValidationIssue {
  code: string;                      // 'DECK_SIZE'|'COLOR_IDENTITY'|'BANNED'|'BANNED_PAIR'|'COPY_LIMIT'|'NOT_RELEASED'|...
  severity: 'error' | 'warning';     // preview cards -> warning, not error
  message: string;
  cardIds?: string[]; zone?: string;
}

export type AnalyticsBlock =
  | { kind: 'histogram'; id: string; title: string; buckets: { label: string; value: number; colorVar?: string }[] }
  | { kind: 'breakdown'; id: string; title: string; slices: { label: string; value: number; colorVar?: string }[] }
  | { kind: 'stat';      id: string; title: string; value: string; hint?: string }   // no tone since 2026-11-23: see the notes below
  | { kind: 'table';     id: string; title: string; columns: string[]; rows: (string | number)[][] };

export type FieldTarget =
  | { column: 'name_norm'|'primary_type'|'cost_value'|'colors_mask'|'ci_mask'|'cheapest_usd'|'popularity' }
  | { jsonbPath: string[]; indexed: 'gin' | 'expression' | 'post-filter' };  // explicit index contract

export type SearchFieldDef =
  | { key: string; label: string; kind: 'text';   target: FieldTarget; match: 'fts'|'trgm'|'exact' }
  | { key: string; label: string; kind: 'number'; target: FieldTarget; ops: ('eq'|'lte'|'gte')[] }
  | { key: string; label: string; kind: 'multiselect'; target: FieldTarget; mode: 'any'|'all';
      options: { value: string; label: string }[] | 'distinct-from-db' }
  | { key: string; label: string; kind: 'colorset'; target: FieldTarget };   // exactly | within | including

export interface GameAdapter<A = Record<string, unknown>> {
  id: GameId; name: string;
  formats: FormatDef[];
  searchFields: SearchFieldDef[];    // core translates whitelisted targets to SQL

  // PURE — no IO. Same code runs client-side (live editor) and server-side (on save).
  validate(deck: DeckSnapshot, cards: Map<string, CardData<A>>): ValidationIssue[];
  analyze(deck: DeckSnapshot, cards: Map<string, CardData<A>>): AnalyticsBlock[];

  // Name -> id resolution is CORE (name_norm exact, then trgm fuzzy); adapters only tokenize.
  parseDecklist(text: string): {
    lines: { rawName: string; qty: number; zoneHint?: string; setHint?: string }[];
    warnings: string[];
  };
  serializeDecklist(deck: DeckSnapshot, cards: Map<string, CardData<A>>): string;

  display: {
    costHtml(card: CardData<A>): string;        // mana pips / DON cost / IKZ
    subtitle(card: CardData<A>): string;        // 'Legendary Creature — Elf' / 'Character — Straw Hat'
    defaultGroupBy: 'primaryType' | 'costValue' | 'tags';
    leaderNoun: string;                          // 'Commander' / 'Leader'
  };

  capabilities: {                                // absent = feature hidden for this game
    combos?: { findForDeck(cardIds: string[], ciMask: number): Promise<ComboHit[]> };  // MTG: Spellbook
    tournaments?: boolean;                       // MTG M3: Topdeck
  };
}
```

Notes: banned pairs are interpreted entirely inside `validate` (core stays game-ignorant); Commander-zone specialness (Partner, Background, "can be your commander") is MTG-adapter logic with a small hand-maintained exceptions list — don't schema-tize it. (2026-11-23: the stat block of `AnalyticsBlock` no longer carries the optional `tone?: 'ok'|'warn'|'bad'` this sketch gave it. No adapter ever set one. TRIM-T2 (`2b907b4`, 2026-11-22) deleted the field and the renderer's branch for it as unused; because this contract named the field, the owner was asked the next day and kept the deletion: "Keep it deleted".)

---

## Sources

**MTG data**
- Scryfall API & terms: https://scryfall.com/docs/api · bulk data: https://scryfall.com/docs/api/bulk-data · rate limits: https://scryfall.com/docs/api/rate-limits · imagery: https://scryfall.com/docs/api/images · terms: https://scryfall.com/docs/terms
- Scryfall JSONL bulk migration (July 2026) + manifest endpoint: https://scryfall.com/blog/two-new-ways-to-sync-scryfall-data-236
- Required User-Agent/Accept headers: https://scryfall.com/blog/user-agent-and-accept-header-now-required-on-the-api-225
- Price provenance (TCGplayer USD / Cardmarket EUR, ~24h): https://scryfall.com/docs/faqs/where-do-scryfall-prices-come-from-7
- Commander Spellbook (MIT, open API + SDKs): https://commanderspellbook.com/about/ · https://spacecowmedia.github.io/commander-spellbook-backend/ · https://github.com/SpaceCowMedia/commander-spellbook-backend
- Topdeck.gg API (self-serve, credit required): https://topdeck.gg/docs/tournaments-v2 · EDHTop16: https://edhtop16.com/about · Melee restricted: https://melee.gg/Policy/Api
- TCGplayer affiliate (impact.com; API frozen separately): https://docs.tcgplayer.com/docs/tcgplayer-affiliate-program · Cardmarket API closed to new apps: https://help.cardmarket.com/en/cardmarket-api
- ManaBox import/export: https://www.manabox.app/guides/collection/import-export/ · community CSV header: https://github.com/StepKie/MtgCsvHelper
- WotC Fan Content Policy: https://company.wizards.com/en/legal/fancontentpolicy

**One Piece**
- Official rules & legal notice: https://en.onepiece-cardgame.com/rules/ · restrictions: https://en.onepiece-cardgame.com/news/restriction.html · 2026 IP notice (physical counterfeits): https://en.onepiece-cardgame.com/news/02_382.html
- Community data: https://github.com/Coko7/vegapull · https://github.com/buhbbl/punk-records · https://optcgapi.com/ · https://www.apitcg.com/ · Limitless dev API: https://docs.limitlesstcg.com/developer.html
- Market landscape: https://onepiecetopdecks.com/ · https://deckbuilder.egmanevents.com/ · https://onepiece.gg/ · https://gumgum.gg/ · https://onepiece.limitlesstcg.com/

**Azuki**
- Official: https://tcg.azuki.com/ · gallery: https://tcg.azuki.com/gallery · how to play: https://tcg.azuki.com/how-to-play · terms: https://tcg.azuki.com/terms-and-conditions
- TCG launch (Apr 2026, $1M presales, $100k Season 1): https://www.prnewswire.com/news-releases/azuki-enters-the-tcg-market-with-over-1m-in-presales-driven-by-direct-to-player-demand-302740220.html
- Gates Awakened set contents (148 cards): https://www.phdgames.com/2026/04/30/azuki-tcg-gate-awakens-azuki-labs/
- Official app (deck builder, events): https://apps.apple.com/us/app/azuki-tcg/id6755568569

**Competitors (2026 reference points)**
- Moxfield: https://www.patreon.com/moxfield · Archidekt: https://archidekt.com/ · TipsyMagic: https://tipsymagic.com/ · comparison landscape: https://manaforge.tools/en/blog/manaforge-vs-moxfield-vs-archidekt · https://grimdeck.com/blog/best-mtg-deck-builder-sites
