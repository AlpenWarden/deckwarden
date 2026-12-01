/**
 * Autofill's plan for a checked ask: the reads, the ranking and the planner,
 * in the order POST /api/decks/autofill ran them while it held this code
 * itself (W9a; moved here on 2026-11-30 so that changing how a shell is
 * planned no longer means editing the endpoint). The route keeps what
 * belongs to HTTP: the limiters, the body's shape, every refusal, the
 * session read behind `ownedOnly`, the entry facts it checks the ids
 * against, the seed's roll and the answer's JSON. This module never refuses
 * and writes nothing. It is handed a list the route has already checked, and
 * answers with the plan.
 *
 * Not a second engine and not a second planner. The candidates come through
 * `gatherSignals` (engine.ts: the one deterministic filter), their order
 * from `rankCandidates` (rank.ts), and the shell from `buildShell` and
 * `finishShell` (autofill.ts, pure). What lives here is the order those run
 * in and what each is handed. The route's docblock says what `goals`,
 * `ownedOnly`, `budgetUsd` and `totalUsd` mean to a caller; the comments
 * below say why each step sits where it does.
 *
 * The reads, in the order they are sent (statement for statement what the
 * route sent; a request's count depends on what the gathers find):
 *
 *   1. two gathers side by side, the curve pool then the base pool;
 *   2. one tournament-signals read over both pools together and, with a
 *      target, beside it, every combo complete within keep ∪ the pools;
 *   3. with a deck total, the fillers' rows, ahead of the plan;
 *   4. without one, the fillers' rows after the plan, where it needs any;
 *   5. the wires of the list, the picks and the filler rows read, with
 *      their legality (two statements).
 *
 * Same seed, same list: nothing here rolls. The seed is the caller's, and
 * `Math.random` is never read.
 */
import { loadCardWires } from "@/lib/cards/wire";
import { loadCompleteCombos } from "@/lib/combos/queries";
import type { DeckCardInput } from "@/lib/decks/cards";
import type { DeckGoals } from "@/lib/decks/goals";
import { toDeckSnapshot } from "@/lib/decks/validation";
import type {
  AutofillMeta,
  CardData,
  DeckEntry,
  FormatDef,
  GameAdapter,
  RecommendMeta,
  ValidationIssue,
  ZoneDef,
} from "@/lib/games/types";
import {
  buildShell,
  finishShell,
  locksStaples,
  type FillerPick,
  type ShellInput,
  type ShellResult,
  type ShellTotalInput,
} from "./autofill";
import { gatherSignals, readCard, type RecommendSnapshot } from "./engine";
import { loadFillerRows, loadTournamentSignals, type ReadFacts } from "./queries";
import { rankCandidates } from "./rank";
import { shellGoals, skippedByGoals, type ShellGoals } from "./shell-goals";

/** Pool sizes per gather (WAVE2 §W9a): curve pool `ne` base, base pool `eq`. */
const CURVE_POOL = 600;
const CURVE_TOURNAMENT_POOL = 200;
const BASE_POOL = 150;
const BASE_TOURNAMENT_POOL = 100;

/** One client-sent card as the server read it (queries.ts' `loadEntryFacts`). */
export type AutofillEntryFacts = ReadFacts & {
  primaryType: string | null;
  costValue: number | null;
};

/**
 * An ask the route has checked. Nothing here is validated again: the adapter
 * declares Autofill, the format has both zones, no kept card sits in the
 * leader zone or outside the playable list, the goals fit the game, every id
 * is a live card of the game and the list is storable.
 */
export interface AutofillRequest {
  adapter: GameAdapter;
  /** What the adapter declares for Autofill; the route answers 400 for a game missing any of the three. */
  meta: RecommendMeta;
  autofill: AutofillMeta;
  curve: NonNullable<RecommendMeta["curve"]>;
  /** The seeded game's and format's ids, as the queries take them. */
  gameId: number;
  formatId: number;
  /** The adapter's format, and the two zones of it the plan reads: the leaders' and the one every pick lands in. */
  format: FormatDef;
  leaderZone: ZoneDef;
  mainZone: ZoneDef;
  leaderIds: readonly string[];
  keep: readonly { cardId: string; zone: string; qty: number }[];
  /** The list as rows: the leaders, one copy each in the leader zone, then `keep`. */
  entries: readonly DeckCardInput[];
  /** The distinct card ids of that list, in its order: the ids `facts` was read for. */
  ids: readonly string[];
  /** Server-authoritative facts for every one of `ids`. */
  facts: ReadonlyMap<string, AutofillEntryFacts>;
  /** The deck's goals, already checked against the game; null = none. */
  goals: DeckGoals | null;
  /** The list's seed: the body's, or the route's roll. */
  seed: number;
  /** The per-card budget and the deck total as the body sent them; neither applies with `ownedBy`. */
  budgetUsd?: number;
  totalUsd?: number;
  /** AUTOFILL-OWNED: the player whose collection the pools are held to; absent = every card. */
  ownedBy?: string;
}

/** What the route answers with, beside the game and the format it was asked for. */
export interface AutofillPlan {
  seed: number;
  picks: ShellResult["picks"];
  groups: ShellResult["groups"];
  /** In the order they are shown: the adapter's line about assumed fillers, the planner's own, then the target's. */
  notes: string[];
  totals: ShellResult["totals"];
  /** The adapter's verdict on the kept list plus the picks. */
  issues: ValidationIssue[];
  /** The wire of every card the answer names: the leaders, the kept cards and the picks. */
  cards: Awaited<ReturnType<typeof loadCardWires>>;
  /** AUTOFILL-TOTAL: the whole deck against its total; present only when one applied. */
  deck?: ShellResult["deck"];
}

export async function planAutofill(request: AutofillRequest): Promise<AutofillPlan> {
  const { adapter, meta, autofill, curve, gameId, formatId, format, leaderZone, mainZone } =
    request;
  const { leaderIds, keep, entries, ids, facts, goals: deckGoals, seed, ownedBy } = request;
  const brackets = adapter.brackets;
  const targetLevel = brackets ? (deckGoals?.targetLevel ?? null) : null;

  // The engine's owned hook, spread into both gathers only when set, so any
  // other ask hands them the options it always has.
  const ownedFilter = ownedBy !== undefined ? { ownedBy } : {};
  const fromCollection = ownedBy !== undefined;
  // A price limit says nothing about a card the player already has (decision 5):
  // neither the per-card budget nor the deck total applies to their own cards.
  const perCardUsd = fromCollection ? undefined : request.budgetUsd;
  const totalUsd = fromCollection ? undefined : request.totalUsd;

  const ciMask = leaderIds.reduce((mask, id) => mask | facts.get(id)!.ciMask, 0);
  const snapshot: RecommendSnapshot = {
    gameId,
    formatId,
    ciMask,
    leaderIds: [...leaderIds],
    entries: entries.map((e) => ({
      cardId: e.cardId,
      qty: e.qty,
      primaryType: facts.get(e.cardId)!.primaryType,
      costValue: facts.get(e.cardId)!.costValue,
    })),
  };

  // Two gathers through the one deterministic filter: the curve pool is the
  // negation of the adapter's base scope, the base pool the scope itself —
  // the "split by isBase" happens in SQL, not by re-sorting one pool.
  const baseScope = autofill.base.scope;
  const [curveGather, baseGather] = await Promise.all([
    gatherSignals(snapshot, {
      poolLimit: CURVE_POOL,
      tournamentPoolLimit: CURVE_TOURNAMENT_POOL,
      scope: { ...baseScope, op: "ne" },
      maxPriceUsd: perCardUsd,
      ...ownedFilter,
    }),
    gatherSignals(snapshot, {
      poolLimit: BASE_POOL,
      tournamentPoolLimit: BASE_TOURNAMENT_POOL,
      scope: baseScope,
      maxPriceUsd: perCardUsd,
      includeCombos: false,
      ...ownedFilter,
    }),
  ]);

  // ONE tournament-signals read over the union (honest absence: a commander
  // set with no aggregated lists yields no topdeck evidence anywhere). With
  // a target, beside it: every combo complete within keep ∪ the pool.
  const poolIds = [
    ...curveGather.candidates.map((c) => c.id),
    ...baseGather.candidates.map((c) => c.id),
  ];
  const [tournaments, poolCombos] = await Promise.all([
    meta.tournaments
      ? loadTournamentSignals(leaderIds, poolIds)
      : Promise.resolve({ context: null, byCandidate: new Map() }),
    targetLevel !== null ? loadCompleteCombos([...ids, ...poolIds]) : Promise.resolve(null),
  ]);

  const deckCards = snapshot.entries.map((e) => ({
    card: { primaryType: e.primaryType, costValue: e.costValue },
    qty: e.qty,
  }));
  const pool = rankCandidates({
    meta,
    deckCards,
    candidates: curveGather.candidates,
    combosByCandidate: curveGather.combosByCandidate,
    tournamentsByCandidate: tournaments.byCandidate,
    tournamentContext: tournaments.context,
  });
  const basePool = rankCandidates({
    meta,
    deckCards,
    candidates: baseGather.candidates,
    combosByCandidate: new Map(),
    tournamentsByCandidate: tournaments.byCandidate,
    tournamentContext: tournaments.context,
  });

  // Planner inputs: slots over countsTowardSize zones; curve/base state
  // from the kept NON-leader cards (the commander is the slot above the
  // template, not a card inside it).
  const countsZones = new Set(format.zones.filter((z) => z.countsTowardSize).map((z) => z.id));
  const keptTotal = entries.filter((e) => countsZones.has(e.zone)).reduce((n, e) => n + e.qty, 0);

  // The target, held as the shell grows (Y6b): the kept list and every
  // candidate as the read sees them — their declared flags alone.
  let goalsCheck: ShellGoals | undefined;
  if (brackets && targetLevel !== null && poolCombos) {
    const zones: Record<string, DeckEntry[]> = {};
    const keptCards = new Map<string, CardData>();
    for (const e of entries) {
      (zones[e.zone] ??= []).push({ cardId: e.cardId, qty: e.qty, tags: [] });
      const f = facts.get(e.cardId)!;
      keptCards.set(e.cardId, readCard(e.cardId, f.primaryType, f.costValue, f));
    }
    const candidates = new Map<string, CardData>();
    for (const c of [...curveGather.candidates, ...baseGather.candidates]) {
      candidates.set(c.id, readCard(c.id, c.primaryType, c.costValue, c));
    }
    goalsCheck = shellGoals({
      meta: brackets,
      deck: { gameId: adapter.id, formatCode: format.code, zones },
      cards: keptCards,
      candidates,
      combos: poolCombos,
      zone: mainZone.id,
      targetLevel,
      answers: deckGoals?.answers ?? null,
    });
  }
  // WAVE4 F: below the adapter's lockMinTarget, measured staples aren't locked in.
  const lockStaples = locksStaples(autofill, targetLevel);

  const shellInput: ShellInput = {
    autofill,
    curve,
    slots: format.deckSize.min - keptTotal,
    keep: entries
      .filter((e) => countsZones.has(e.zone) && e.zone !== leaderZone.id)
      .map((e) => ({
        qty: e.qty,
        card: {
          primaryType: facts.get(e.cardId)!.primaryType,
          costValue: facts.get(e.cardId)!.costValue,
        },
      })),
    ciMask,
    pool,
    basePool,
    tournamentContext: tournaments.context,
    tournamentsByCandidate: tournaments.byCandidate,
    comboCandidateIds: new Set(curveGather.combosByCandidate.keys()),
    zone: mainZone.id,
    seed,
  };

  // A deck total (AUTOFILL-TOTAL): what the fit step cannot see for itself.
  // The leaders and the kept cards never leave, so their cost is fixed: the
  // facts read above holds each one's cheapest printing, and one with no
  // known price is counted beside the figure, never as $0. The fillers'
  // rows are read here, ahead of the plan, for their price: the dearest the
  // adapter may use for this identity (with no cost texts it spreads the
  // slots over every filler that fits), so the fit never counts them low.
  let fillerRows: Awaited<ReturnType<typeof loadFillerRows>> | null = null;
  let deckTotal: ShellTotalInput | undefined;
  let fillerUsd: number | null = null;
  if (totalUsd !== undefined) {
    let keptCents = 0;
    let keptUnpriced = 0;
    for (const e of entries) {
      const price = facts.get(e.cardId)!.cheapestUsd;
      if (price === null) keptUnpriced += e.qty;
      else keptCents += Math.round(Number(price) * 100) * e.qty;
    }
    deckTotal = {
      totalUsd,
      keptUsd: keptCents / 100,
      keptUnpriced,
      leaderNoun: adapter.display.leaderNoun,
      leaders: leaderIds.length,
      keptCards: keep.reduce((n, k) => n + k.qty, 0),
    };
    fillerRows = await loadFillerRows(gameId, formatId, autofill.base.fillerNames);
    const usable = new Set(
      autofill.base
        .fillers({ ciMask, n: autofill.base.fillerNames.length, costTexts: [] })
        .map((f) => f.name),
    );
    const prices = fillerRows
      .filter((r) => usable.has(r.name) && r.cheapestUsd !== null)
      .map((r) => Number(r.cheapestUsd));
    fillerUsd = prices.length > 0 ? Math.max(...prices) : null;
  }

  const draft = buildShell({
    ...shellInput,
    goals: goalsCheck,
    lockStaples,
    ...(deckTotal
      ? { fit: { totalUsd: deckTotal.totalUsd, keptUsd: deckTotal.keptUsd, fillerUsd } }
      : {}),
  });
  // What the target kept out: the shell the same seed plans with no goals,
  // walked against the check — one note per rule, in the adapter's words.
  // That shell is planned with no total either (AUTOFILL-TOTAL), so what the
  // budget took out is never blamed on the target.
  // Then what building up to the target brought in, or is still short
  // (AUTOFILL-REACH): the planner's counts, worded by the adapter. With a
  // total they are counted after the fit, and the short line names it.
  const goalNotes =
    brackets && goalsCheck && targetLevel !== null
      ? [
          ...brackets.shellNotes(
            skippedByGoals(goalsCheck, buildShell(shellInput).picks),
            targetLevel,
          ),
          ...(draft.reach && brackets.reachNotes
            ? brackets.reachNotes(
                {
                  ...draft.reach,
                  budgetUsd: perCardUsd,
                  ...(fromCollection ? { fromCollection } : {}),
                  ...(totalUsd !== undefined ? { totalUsd } : {}),
                },
                targetLevel,
              )
            : []),
        ]
      : [];

  // Fillers (adapter basics) + the wire read the response needs anyway. With
  // a deck total the rows were read ahead of the plan (above).
  fillerRows ??=
    draft.fillerNeed > 0 ? await loadFillerRows(gameId, formatId, autofill.base.fillerNames) : [];
  const wires = await loadCardWires(
    [...ids, ...draft.picks.map((p) => p.cardId), ...fillerRows.map((r) => r.id)],
    formatId,
  );
  const wireById = new Map(wires.map((w) => [w.id, w]));

  let fillerPicks: FillerPick[] = [];
  if (draft.fillerNeed > 0) {
    // Pip counts from every chosen nonbase card (leaders + keeps + picks).
    const costTexts: string[] = [];
    const nonbaseIds = new Set([
      ...leaderIds,
      ...keep.map((k) => k.cardId),
      ...draft.picks.filter((p) => p.group !== "base").map((p) => p.cardId),
    ]);
    for (const id of nonbaseIds) {
      const wire = wireById.get(id);
      if (!wire) continue;
      if (autofill.base.isBase({ primaryType: wire.primaryType, costValue: wire.costValue })) {
        continue;
      }
      const cost = autofill.costTextOf(wire.attrs);
      if (cost) costTexts.push(cost);
    }
    const rowByName = new Map(fillerRows.map((r) => [r.name, r]));
    fillerPicks = autofill.base.fillers({ ciMask, n: draft.fillerNeed, costTexts }).flatMap((f) => {
      const row = rowByName.get(f.name);
      // A missing filler row (unresolvable name) becomes an honest
      // shortfall note in finishShell, never a silent substitute.
      return row
        ? [
            {
              cardId: row.id,
              name: row.name,
              qty: f.qty,
              cheapestUsd: row.cheapestUsd,
              why: f.why,
            },
          ]
        : [];
    });
  }

  const shell = finishShell(draft, fillerPicks, {
    zone: mainZone.id,
    budgetUsd: perCardUsd,
    ...(fromCollection ? { fromCollection } : {}),
    ...(deckTotal ? { total: deckTotal } : {}),
  });
  // The fillers are assumed, never checked against the collection (the
  // owner's decision 4): the adapter's line says so, first among the notes,
  // whenever such a list holds any.
  const fillerNote =
    fromCollection &&
    autofill.base.collectionNote !== undefined &&
    shell.picks.some((p) => p.tier === "filler")
      ? [autofill.base.collectionNote]
      : [];

  // Authoritative validation over keep + picks — same pure adapter code the
  // editor runs. Same-card entries merge (kept basics + fillers).
  const mergedEntries = new Map<string, DeckCardInput>();
  for (const e of [
    ...entries,
    ...shell.picks.map((p) => ({ cardId: p.cardId, zone: p.zone, qty: p.qty, tags: [] })),
  ]) {
    const key = `${e.zone}\u0000${e.cardId}`;
    const prev = mergedEntries.get(key);
    if (prev) prev.qty += e.qty;
    else mergedEntries.set(key, { ...e });
  }
  const usedIds = new Set([...mergedEntries.values()].map((e) => e.cardId));
  const cardData = new Map<string, CardData>();
  for (const wire of wires) {
    if (usedIds.has(wire.id)) cardData.set(wire.id, wire);
  }
  const validation = adapter.validate(
    toDeckSnapshot(adapter.id, format, [...mergedEntries.values()]),
    cardData,
  );

  return {
    seed: shell.seed,
    picks: shell.picks,
    groups: shell.groups,
    notes: [...fillerNote, ...shell.notes, ...goalNotes],
    totals: shell.totals,
    issues: validation,
    cards: wires.filter((w) => usedIds.has(w.id)),
    // AUTOFILL-TOTAL: the whole deck against its total, and only with one.
    ...(shell.deck ? { deck: shell.deck } : {}),
  };
}
