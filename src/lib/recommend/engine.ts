/**
 * Recommendation engine entry point (P3.1): batched IO (queries.ts) feeding
 * the pure ranker (rank.ts). Consumes only the adapter interface — the
 * game's RecommendMeta — never game internals.
 *
 * Candidate sources, deterministic by construction:
 *   A. popularity pool — top cards by the game's popularity signal that pass
 *      the filter (legality / color identity / budget / not-in-deck / no
 *      never-advise cards / owned-hook);
 *   B. combo participants — cards one piece short of a color-fit combo with
 *      the deck, re-checked through the SAME filter;
 *   C. tournament tech (P3.8) — the cards most played with the deck's EXACT
 *      commander set in settled top-16 lists, re-checked through the same
 *      filter. Commander-specific tech the global pool never surfaces is
 *      the point; a commander set with no aggregated lists contributes no
 *      candidates and no evidence (honest absence);
 *   D. the list's themes (COMMANDER-FIT) — the most played cards carrying a
 *      word the list is built around (Magic: a type most of its cards share,
 *      or one its commander's rules text names), re-checked through the
 *      same filter. The one source that reads the deck in front of it and
 *      its leader: without it a Sliver was never a candidate for a Sliver
 *      list (the popularity pool ends long before the first one). A list
 *      its adapter reads no theme from contributes none.
 *
 * A deck with no leader has ci_mask 0, so only colorless-identity cards fit
 * — correct (that IS the empty color identity), just sparse; P3.2 decides
 * how the panel presents that state. Draft decks (P2.8 lazy creation) have
 * no deck row — snapshot callers (W9a autofill) feed the same engine
 * through `recommendForSnapshot`/`gatherSignals`, not a second engine.
 *
 * W9a split: `gatherSignals` owns candidate assembly (sources A–C through
 * the one deterministic filter), `recommendForSnapshot` adds the tournament
 * signals read + ranking, and `recommendForDeck` is the thin deck-row
 * wrapper. Autofill (autofill-service.ts, behind its route) calls
 * `gatherSignals` twice (curve pool / base pool via `scope`) and loads
 * tournament signals ONCE over the union — which is why the signals read is
 * not inside `gatherSignals`.
 *
 * Y6a (WAVE4 D7): rank all → goals → slice. `recommendForSnapshot` ranks
 * every candidate, checks them against the deck's goals in rank order
 * (goals.ts' applyGoals) and only then cuts to the limit. For a game with
 * `brackets` and a list with a leader it reads the list first, on the
 * server: the adapter's own `assess` over the entries' declared flags
 * (queries.ts' ReadFacts) and the list's complete combos — ONE more
 * statement (loadCompleteCombos, run beside the candidate gather), the
 * share page's pattern without its freshness read, which moves no level.
 *
 * BRACKET-UP (power first): with `powerFirst` and a target the list is
 * below, the cards the adapter's `brackets.toward` counts lead the list,
 * from every card the goals keep rather than the top rows (on the dev
 * corpus at a target of 4, the 25 best rows held enough Game Changer
 * spells for 90 of 179 precons, the whole list for all of them), then the
 * rest.
 *
 * COMMANDER-FIT: `recommendForSnapshot` reads the list's themes first — ONE
 * statement by primary key for the list's own texts (queries.ts'
 * loadThemeRows), then the adapter's pure read — and hands them to the
 * gather (source D, and each candidate row's text) and to the ranker. Only
 * Suggestions passes them: Autofill and Swap Lab call `gatherSignals` and
 * the ranker without, and get what they got before.
 *
 * CURVE-GAP: `recommendForSnapshot` asks the same two for the curve as
 * Suggestions read it — the gather for each candidate row's text at the
 * adapter's `curve.path` (Magic's type line: a land typed under another
 * type is then no curve card), the ranker for a gap weighed by the cards
 * missing. Both are asks, like the themes: Autofill and Swap Lab make
 * neither, and their pools rank as they did.
 *
 * CURVE-GAP amended (the owner's call of 2026-11-17, "Keep lands out"):
 * `recommendForSnapshot` offers a card the adapter calls `needsCombo`
 * (Magic: a land) only when it completes a combo with the list (`offered`).
 * With the curve's overstated gaps gone, the most played cards a list does
 * not run led some lists, and many of those are lands, which no signal
 * here can judge: on the 174 precons 129 of the rows were lands, 118 of
 * them on a tournament line. The rule is applied after the gather, so the
 * pools, and with them every other card's place, are what they were.
 */
import type { DeckGoals } from "@/lib/decks/goals";
import { playableEntries } from "@/lib/decks/playable";
import { loadCompleteCombos } from "@/lib/combos/queries";
import { findAdapter } from "@/lib/games/registry";
import { findFormatById, gameCodeById } from "@/db/seed-data";
import type {
  BracketInput,
  CardData,
  CompleteCombo,
  DeckEntry,
  DeckTheme,
  GameAdapter,
  RecommendMeta,
} from "@/lib/games/types";
import {
  applyGoals,
  type GoaledRecommendation,
  type GoalsRead,
  type SuggestionGoals,
} from "./goals";
import { rankCandidates } from "./rank";
import {
  loadCandidatePool,
  loadCandidateRows,
  loadComboSignals,
  loadDeckEntries,
  loadThemeCandidates,
  loadThemeRows,
  loadTournamentCandidates,
  loadTournamentSignals,
  type CandidateFilter,
  type ReadFacts,
} from "./queries";
import { readThemes, THEME_POOL_LIMIT, THEME_POOL_THEMES } from "./themes";
import type { CandidateCard, CandidateCombo } from "./types";

export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 50;
/** Popularity-pool size before ranking; plenty above any response limit. */
export const POOL_LIMIT = 300;
/** Tournament-candidate pool size (source C) — the most-played tech first. */
export const TOURNAMENT_POOL_LIMIT = 100;

export interface RecommendOptions {
  limit?: number;
  /** Budget filter: only cards with a known price ≤ this (USD). */
  maxPriceUsd?: number;
  /**
   * Collections hook — see CandidateFilter: the player whose collection
   * restricts the pool; set by the route's opt-in `?owned=1` (P3.7).
   */
  ownedBy?: string;
  /**
   * The deck's goals as this request may apply them (Y6a): the owner's
   * (target, budget, answers), a visitor's public subset (the target only —
   * the budget and the answers are the owner's), or a draft's own.
   */
  goals?: SuggestionGoals | Pick<DeckGoals, "targetLevel"> | null;
  /**
   * BRACKET-UP's power first (the "Upgrade toward" sheet's ask): with a
   * target above what the list shows, the cards the adapter's
   * `brackets.toward` counts lead the list, as many as it needs, from the
   * whole ranked list rather than its top rows, then the rest in rank
   * order, cut to the limit. A lead card is one the curve buckets: the
   * upgrade pairs each card with one at its cost, and a card the curve
   * leaves out (a land) can't be paired, so it keeps its rank instead.
   */
  powerFirst?: boolean;
}

/** What Suggestions get (Y6a): the list, what the goals hid from it, and whether the combo scan was cut. */
export interface RecommendResult {
  /** Rank order, at most the limit; each row's goal conflicts beside its evidence. */
  recommendations: GoaledRecommendation[];
  /** Hidden by the goals — the cards that ranked above the list's last row. */
  hidden: GoaledRecommendation[];
  /**
   * The one-away combo scan reached its cap (COMBO_SCAN_LIMIT), so a rarer
   * combo a card would complete wasn't checked against the goals either.
   */
  combosTruncated: boolean;
}

const NO_RESULT: RecommendResult = { recommendations: [], hidden: [], combosTruncated: false };

export interface RecommendDeckRow {
  id: string;
  gameId: number;
  formatId: number;
  ciMask: number;
  /** Command-zone denorm, entry order (the tournament queries sort it). */
  leaderIds: string[];
}

/** One deck entry with the fields curve bucketing reads (loadDeckEntries shape). */
export interface SnapshotEntry {
  cardId: string;
  qty: number;
  primaryType: string | null;
  costValue: number | null;
  /** The entry's zone (a saved deck's); absent = the leader zone for `leaderIds`, else the main zone. */
  zone?: string;
  /** Y6a: what the server-side bracket read takes of the card; absent on any entry = no read. */
  facts?: ReadFacts;
}

/**
 * A deck's recommendation-relevant state without a deck row — what W9a's
 * autofill builds from the POST body its route has checked
 * (autofill-service.ts), and what `recommendForDeck` builds from the stored
 * deck.
 */
export interface RecommendSnapshot {
  gameId: number;
  formatId: number;
  ciMask: number;
  leaderIds: string[];
  /** All zones, leaders included — these ids are never candidates. */
  entries: SnapshotEntry[];
}

/**
 * Knobs Autofill (autofill-service.ts) turns per `gatherSignals` call;
 * everything is a plain default for the recommendations path. The
 * CandidateFilter stays an internal shape assembled HERE (snapshot + opts)
 * so "legal / color-fit / budget / not-in-deck" cannot drift between
 * callers — W9b consumes the route, never a third gather variant.
 */
export interface GatherOptions {
  maxPriceUsd?: number;
  /** Collections hook — see CandidateFilter: the player whose collection restricts the pools. */
  ownedBy?: string;
  /** Popularity-pool size; default POOL_LIMIT. */
  poolLimit?: number;
  /** Tournament-candidate pool size; default TOURNAMENT_POOL_LIMIT. */
  tournamentPoolLimit?: number;
  /**
   * Whitelisted scopes (W9a: curve pool `ne` Land, base pool `eq` Land; Y7a:
   * Swap Lab's nonland scope and cost window together).
   */
  scope?: CandidateFilter["scope"];
  /** Combo signals load (default true; the base-pool call turns it off). */
  includeCombos?: boolean;
  /** Swap Lab (Y7a): only cards sharing a role; each candidate carries its roles. */
  roles?: CandidateFilter["roles"];
  /**
   * Never candidates beyond the snapshot's own cards (Y7a: the swapped card,
   * which the snapshot leaves out so the combo scan and the curve see the
   * list without it).
   */
  excludeCardIds?: readonly string[];
  /**
   * The list's themes (COMMANDER-FIT), strongest first — Suggestions' alone.
   * With them the strongest few each bring a pool of the most played cards
   * carrying their word (source D), and every candidate row carries the
   * text the ranker matches. Absent or empty = no theme source, no text.
   */
  themes?: readonly DeckTheme[];
  /**
   * CURVE-GAP — Suggestions' alone: every candidate row carries its text at
   * the adapter's `curve.path`, which the curve's predicate reads off the
   * row. Absent = no such text, and a candidate is bucketed by its fields,
   * as before.
   */
  includeCurveText?: boolean;
}

/** The game's adapter, or undefined for an unknown game id or one without an adapter (azuki). */
export function adapterFor(gameId: number): GameAdapter | undefined {
  return findAdapter(gameCodeById(gameId));
}

/**
 * Candidate assembly (sources A–C) for one snapshot: the deterministic
 * filter, the pools, and combo participation — everything up to (but not
 * including) the tournament-signals read, which callers run once over
 * however many gathers they made.
 */
export async function gatherSignals(
  snapshot: RecommendSnapshot,
  opts: GatherOptions = {},
): Promise<{
  candidates: CandidateCard[];
  combosByCandidate: Map<string, CandidateCombo[]>;
  /** The one-away combo scan reached its cap (Y6a — disclosed with goals). */
  combosTruncated: boolean;
}> {
  const adapter = adapterFor(snapshot.gameId);
  const meta = adapter?.recommend;
  if (!meta) return { candidates: [], combosByCandidate: new Map(), combosTruncated: false };
  // The adapter's bracket flags ride every candidate row (Y6a's goals check).
  const flagPaths = adapter.brackets?.flagPaths;

  const deckCardIds = [...new Set(snapshot.entries.map((e) => e.cardId))];
  const themes = meta.themes && opts.themes && opts.themes.length > 0 ? opts.themes : [];
  const themePath = themes.length > 0 ? meta.themes?.path : undefined;
  const curvePath = opts.includeCurveText ? meta.curve?.path : undefined;

  const filter: CandidateFilter = {
    gameId: snapshot.gameId,
    formatId: snapshot.formatId,
    deckCiMask: snapshot.ciMask,
    excludeCardIds: [...new Set([...deckCardIds, ...(opts.excludeCardIds ?? [])])],
    maxPriceUsd: opts.maxPriceUsd,
    ownedBy: opts.ownedBy,
    exclude: meta.exclude,
    scope: opts.scope,
    roles: opts.roles,
    themePath,
    curvePath,
  };

  const [pool, comboSignals, tournamentPool, themePools] = await Promise.all([
    loadCandidatePool(filter, opts.poolLimit ?? POOL_LIMIT, flagPaths),
    meta.combos && (opts.includeCombos ?? true)
      ? loadComboSignals(deckCardIds, snapshot.ciMask, snapshot.leaderIds)
      : Promise.resolve({ byCandidate: new Map<string, CandidateCombo[]>(), truncated: false }),
    meta.tournaments
      ? loadTournamentCandidates(
          filter,
          snapshot.leaderIds,
          opts.tournamentPoolLimit ?? TOURNAMENT_POOL_LIMIT,
          flagPaths,
        )
      : Promise.resolve([]),
    // Source D: one pool per theme, the strongest few — in parallel.
    themePath !== undefined
      ? Promise.all(
          themes
            .slice(0, THEME_POOL_THEMES)
            .map((t) =>
              loadThemeCandidates({ ...filter, themePath }, t.word, THEME_POOL_LIMIT, flagPaths),
            ),
        )
      : Promise.resolve([]),
  ]);
  const combosByCandidate = comboSignals.byCandidate;

  // Each source's cards once, in source order: popularity, tournaments, themes.
  const pooled = new Set(pool.map((c) => c.id));
  const beyondPool: CandidateCard[] = [];
  for (const c of [...tournamentPool, ...themePools.flat()]) {
    if (pooled.has(c.id)) continue;
    pooled.add(c.id);
    beyondPool.push(c);
  }

  // Combo-sourced candidates outside those pools still face the same
  // deterministic filter (legality/budget/...) before they may rank.
  const comboOnlyIds = [...combosByCandidate.keys()].filter((id) => !pooled.has(id));
  const comboRows = await loadCandidateRows(filter, comboOnlyIds, flagPaths);

  const candidates = [...pool, ...beyondPool, ...comboRows];

  return { candidates, combosByCandidate, combosTruncated: comboSignals.truncated };
}

/**
 * A card as the server's bracket read takes it (Y6a): its identity facts
 * and, in `attrs`, the adapter's declared flags alone (all `assess` and
 * `impact` read there — pinned in bracket-impact.test.ts). No legality: it
 * blocks a read's status, never a level, and the candidate filter and
 * validate own it. The two values a candidate row doesn't carry
 * (colorsMask, isLeaderCandidate) no read takes. Autofill's goals check
 * (Y6b) builds its cards the same way.
 */
export function readCard(
  id: string,
  primaryType: string | null,
  costValue: number | null,
  f: Omit<ReadFacts, "colorsMask" | "isLeaderCandidate" | "isPreview"> &
    Partial<Pick<ReadFacts, "colorsMask" | "isLeaderCandidate" | "isPreview">>,
): CardData {
  return {
    id,
    name: f.name,
    externalKey: f.externalKey,
    primaryType,
    costValue,
    colorsMask: f.colorsMask ?? 0,
    ciMask: f.ciMask,
    isLeaderCandidate: f.isLeaderCandidate ?? false,
    isPreview: f.isPreview ?? false,
    cheapestUsd: f.cheapestUsd === null ? null : Number(f.cheapestUsd),
    popularity: f.popularity,
    attrs: f.flags,
    legality: [],
  };
}

/** Whether this snapshot gets a server-side read: the game has `brackets`, the list a leader and every entry its facts. */
export function readable(adapter: GameAdapter, snapshot: RecommendSnapshot): boolean {
  return (
    adapter.brackets !== undefined &&
    snapshot.leaderIds.length > 0 &&
    snapshot.entries.every((e) => e.facts !== undefined)
  );
}

/**
 * The list's read for the goals check (Y6a): the snapshot as a DeckSnapshot
 * (a saved deck's zones; a draft's leaders in the leader zone, the rest in
 * the main zone — the same list either way for Commander), its cards, its
 * complete combos, the goals' target and answers. Freshness is left out —
 * it moves the read's status, never a level. Then each candidate as the
 * read sees it, with the combos it would complete (the one-away pivot,
 * whole: every other piece in the list).
 */
export function goalsRead(
  adapter: GameAdapter,
  snapshot: RecommendSnapshot,
  combos: readonly CompleteCombo[],
  candidates: readonly CandidateCard[],
  combosByCandidate: ReadonlyMap<string, readonly CandidateCombo[]>,
  goals: RecommendOptions["goals"],
): GoalsRead | null {
  const brackets = adapter.brackets;
  const formatCode = findFormatById(snapshot.formatId)?.code;
  const format = adapter.formats.find((f) => f.code === formatCode);
  if (!brackets || !format) return null;
  const leaderZone = format.zones.find((z) => z.isLeaderZone)?.id;
  const mainZone = format.zones.find((z) => !z.isLeaderZone)?.id;
  const leaders = new Set(snapshot.leaderIds);
  const zones: Record<string, DeckEntry[]> = {};
  const cards = new Map<string, CardData>();
  for (const e of snapshot.entries) {
    const zone = e.zone ?? (leaders.has(e.cardId) ? leaderZone : mainZone);
    if (!zone || !e.facts) continue;
    (zones[zone] ??= []).push({ cardId: e.cardId, qty: e.qty, tags: [] });
    cards.set(e.cardId, readCard(e.cardId, e.primaryType, e.costValue, e.facts));
  }
  const input: BracketInput = {
    deck: { gameId: adapter.id, formatCode: format.code, zones },
    cards,
    combos,
    freshness: null,
    targetLevel: goals?.targetLevel ?? null,
    answers: (goals && "answers" in goals ? goals.answers : null) ?? null,
  };
  return {
    input,
    read: brackets.assess(input),
    candidates: new Map(
      candidates.map((c) => [
        c.id,
        {
          card: readCard(c.id, c.primaryType, c.costValue, c),
          completes: (combosByCandidate.get(c.id) ?? []).map((k) => ({
            key: k.key,
            cardPieces: [...k.withPieces.map((p) => p.cardId), c.id].sort(),
            templates: k.templates,
            tag: k.tag,
            relevant: k.relevant,
            results: k.results,
            popularity: k.popularity,
          })),
        },
      ]),
    ),
  };
}

/**
 * The list's themes (COMMANDER-FIT): its own texts by primary key, then the
 * adapter's pure read. [] for a game that declares none — no statement is
 * spent — and for a list the adapter reads none from.
 */
export async function snapshotThemes(
  adapter: GameAdapter,
  snapshot: RecommendSnapshot,
): Promise<DeckTheme[]> {
  const meta = adapter.recommend?.themes;
  if (!meta || snapshot.entries.length === 0) return [];
  const rows = await loadThemeRows(
    snapshot.gameId,
    snapshot.entries.map((e) => e.cardId),
    snapshot.leaderIds,
    meta,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const leaders = new Set(snapshot.leaderIds);
  // Copies per card over every zone; a leader is read once, as a leader.
  const qty = new Map<string, number>();
  for (const e of snapshot.entries) qty.set(e.cardId, (qty.get(e.cardId) ?? 0) + e.qty);
  return readThemes(
    meta,
    [...qty].flatMap(([cardId, n]) => {
      const row = byId.get(cardId);
      if (!row) return [];
      return leaders.has(cardId)
        ? [{ text: row.text, qty: n, leader: { name: row.name, rules: row.rules } }]
        : [{ text: row.text, qty: n }];
    }),
  );
}

/**
 * What Suggestions may offer (CURVE-GAP amended): every candidate, but one
 * the adapter calls `needsCombo` only when it completes a combo with the
 * list. Pure, order kept. For such a card (Magic: a land) the adapter says
 * nothing else here can tell whether this list wants it: its rank and its
 * tournament play are true of it in any list of these colors, and no land
 * count or color is read. So no other line offers it, a theme's word on
 * the face behind a land included. A game that declares no such card
 * offers every candidate.
 */
export function offered(
  meta: Pick<RecommendMeta, "needsCombo">,
  candidates: readonly CandidateCard[],
  combosByCandidate: ReadonlyMap<string, readonly CandidateCombo[]>,
): CandidateCard[] {
  const { needsCombo } = meta;
  if (!needsCombo) return [...candidates];
  return candidates.filter((c) => !needsCombo(c) || (combosByCandidate.get(c.id)?.length ?? 0) > 0);
}

export async function recommendForSnapshot(
  snapshot: RecommendSnapshot,
  opts: RecommendOptions = {},
): Promise<RecommendResult> {
  const adapter = adapterFor(snapshot.gameId);
  const meta = adapter?.recommend;
  if (!meta) return NO_RESULT; // game without recommendation signals (OPTCG stub)

  const limit = Math.min(Math.max(1, opts.limit ?? DEFAULT_LIMIT), MAX_LIMIT);
  const withRead = readable(adapter, snapshot);
  const themes = await snapshotThemes(adapter, snapshot);
  const [gathered, completeCombos] = await Promise.all([
    gatherSignals(snapshot, {
      maxPriceUsd: opts.maxPriceUsd,
      ownedBy: opts.ownedBy,
      themes,
      includeCurveText: true,
    }),
    withRead ? loadCompleteCombos(snapshot.entries.map((e) => e.cardId)) : Promise.resolve(null),
  ]);
  const { combosByCandidate, combosTruncated } = gathered;
  // A land is offered only for a combo with the list (the owner's call).
  const candidates = offered(meta, gathered.candidates, combosByCandidate);

  // One batched signals read for every candidate from any source; absence
  // (no aggregated lists for this commander set) yields a null context and
  // an empty map — the ranker then emits no tournament evidence at all.
  const tournaments = meta.tournaments
    ? await loadTournamentSignals(
        snapshot.leaderIds,
        candidates.map((c) => c.id),
      )
    : { context: null, byCandidate: new Map() };

  // Rank all → goals → slice: the cut comes after the goals (Y6a).
  const ranked = rankCandidates({
    meta,
    deckCards: snapshot.entries.map((e) => ({
      card: { primaryType: e.primaryType, costValue: e.costValue },
      qty: e.qty,
    })),
    candidates,
    combosByCandidate,
    tournamentsByCandidate: tournaments.byCandidate,
    tournamentContext: tournaments.context,
    themes,
    curveGap: "cards",
  });
  const read =
    completeCombos !== null
      ? goalsRead(adapter, snapshot, completeCombos, candidates, combosByCandidate, opts.goals)
      : null;
  const { kept, hidden } = applyGoals(ranked, opts.goals ?? null, read, adapter.brackets, limit);
  const target = opts.goals?.targetLevel ?? null;
  const toward =
    opts.powerFirst && read && target !== null
      ? (adapter.brackets?.toward?.(read.read, read.input, target) ?? null)
      : null;
  if (!toward) return { recommendations: kept, hidden, combosTruncated };

  // Power first: the lead from every card the goals keep, then the usual
  // list without it. `hidden` stays the usual cut's.
  const all = applyGoals(ranked, opts.goals ?? null, read, adapter.brackets, ranked.length);
  const lead = all.kept
    .filter((r) => {
      const card = read?.candidates.get(r.cardId)?.card;
      return card !== undefined && toward.counts(card) && meta.curve?.bucketOf(r) !== null;
    })
    .slice(0, toward.more);
  const leads = new Set(lead.map((r) => r.cardId));
  const rest = all.kept.filter((r) => !leads.has(r.cardId));
  return { recommendations: [...lead, ...rest].slice(0, limit), hidden, combosTruncated };
}

export async function recommendForDeck(
  deck: RecommendDeckRow,
  opts: RecommendOptions = {},
): Promise<RecommendResult> {
  const adapter = adapterFor(deck.gameId);
  if (!adapter?.recommend) return NO_RESULT;
  const entries = await loadDeckEntries(deck.id, adapter.brackets?.flagPaths);
  // The playable list (DECK-TOKENS): a token is no curve slot, combo piece or read fact.
  const format = adapter.formats.find((f) => f.code === findFormatById(deck.formatId)?.code);
  return recommendForSnapshot(
    {
      gameId: deck.gameId,
      formatId: deck.formatId,
      ciMask: deck.ciMask,
      leaderIds: deck.leaderIds,
      entries: format ? playableEntries(entries, format) : entries,
    },
    opts,
  );
}
