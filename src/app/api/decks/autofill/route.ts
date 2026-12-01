/**
 * POST /api/decks/autofill (W9a) — the starter-shell engine's API. Takes a
 * SNAPSHOT (game, format, leaders, kept cards as ids), returns a planned
 * shell with evidence on every pick, and **writes nothing** — the W9b
 * review sheet renders the plan and applying it goes through the editor's
 * normal autosave path. Draft-safe by construction: no deck row needed.
 *
 * The client sends ids only; every fact (type, cost, color identity,
 * legality, price) is read server-side, so a crafted body can't smuggle a
 * wrong ciMask past the deterministic filter. `leaderIds` owns the command
 * zone — keep entries there answer 400, and so do keep entries in a zone
 * outside the playable list (DECK-TOKENS: the Tokens zone is no part of the
 * 100 the plan fills).
 *
 * A game whose adapter declares no `recommend.autofill` answers 400 (One
 * Piece — that IS the OP deliverable; no apology copy, it's an API).
 *
 * Goals (Y6b, WAVE4 D7): `goals` is the deck's own (the editor sends what
 * Suggestions' draft POST sends — goals.ts' `suggestionGoals`), checked
 * against the game like a stored deck's (`goalsSchema`, 400 "Invalid
 * goals"). With a target the shell stays inside it: the planner asks the
 * adapter's `impact` about every card against the list as it grows
 * (shell-goals.ts), one more statement loads every combo complete within
 * keep ∪ the candidate pool (so two picks completing one together are
 * caught), the lock tier is off below the adapter's `lockMinTarget`, and
 * the notes say what the target kept out — counted against the shell the
 * same seed plans with no goals. The budget filter stays `budgetUsd`, the
 * sheet's own control (it starts from the deck's goal). With no target —
 * goals absent, or a budget alone — nothing changes: fixed-seed shells are
 * byte-identical (the planner's golden; the live seed-1,234,567 shell).
 *
 * Reach (AUTOFILL-REACH, the owner's call of 2026-11-17): a target that is
 * set is also built up to. Where the planned shell is short of it by the
 * adapter's own measure (`brackets.toward`: for Magic a count of Game
 * Changers), the planner swaps the best-ranked candidates that count in for
 * its weakest sampled picks, from the pools already gathered here, so the
 * per-card budget still holds and nothing more is read. The notes say what
 * came in, or what the shell is still short (`brackets.reachNotes`). A
 * shell that already shows its target is unchanged, pick for pick.
 *
 * Only cards I own (AUTOFILL-OWNED, the owner's ask of 2026-11-24):
 * `ownedOnly: true` builds the shell from the asking player's collection.
 * It is the one ask that reads the session, and it reads it only then: any
 * other body is answered as before, with no session read and no collection
 * read. The answer is a filtered list or none at all, never an unfiltered
 * one: signed out is 401, an account with no collection row is 409 with
 * `reason: "no-collection"`, and both gathers get the player (`ownedBy`, the
 * engine's filter, a probe on the collection: OWNED-FILTER), so every ranked
 * pick is a card they own any printing of. The filter is strict (the
 * owner's decision 3): slots the collection cannot fill stay open and the
 * shortfall note counts them. The adapter's fillers are assumed, not
 * checked (decision 4), and its `collectionNote` says so. A per-card budget
 * in the same body is ignored (decision 5): a price limit says nothing
 * about a card the player already has. The answer carries
 * `owned: { applied: true }`, and only then. `cards` still holds the
 * leaders and the kept cards, which need not be owned.
 *
 * A deck total (AUTOFILL-TOTAL, the owner's idea 5 of 2026-11-24):
 * `totalUsd` is a budget for the whole deck, and the list is fitted under
 * it: the leaders, the kept cards and every pick, at their cheapest
 * printings. It is its own field, never part of `goals` (the deck's goals
 * reach every other route through `suggestionGoals`, which leaves the total
 * out on purpose). With it the planner swaps its priciest picks for the
 * best-ranked cheaper cards of the same group until the deck is at or under
 * the total (autofill.ts' fit step); the leaders and the kept cards never
 * leave, so their prices are handed to it, and so is a filler's price,
 * which is why the fillers are read before the plan here and after it
 * otherwise (the same one statement). A target is kept wherever the total
 * allows and gives way where it does not (the owner's decision 17): the
 * reach notes are counted after the fit and name the total. The answer
 * gains `deck`: the whole deck's figure against the total, worked out once,
 * for the sheet's footer; where the deck is still over, a note says how far
 * and why. Ignored with `ownedOnly` (decision 5), like the per-card budget.
 * With no `totalUsd` nothing above runs and the answer has no `deck`.
 *
 * Caching intent: force-dynamic + no-store — output depends on the body
 * and (for omitted seeds) a server roll, and with `ownedOnly` on who is
 * asking. Rate-limited per IP as the app's costliest read; W9b's reroll
 * button spends this budget. An `ownedOnly` ask also spends a bucket of
 * the player's own, once the session is proven.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { findFormat, GAME_ID } from "@/db/seed-data";
import { badRequest, noStoreJson, parseJsonBody } from "@/lib/api/json";
import { playableGameSchema } from "@/lib/api/playable-game";
import { getSessionUserId } from "@/lib/auth";
import { loadCardWires } from "@/lib/cards/wire";
import { hasCollection } from "@/lib/collection/owned";
import { loadCompleteCombos } from "@/lib/combos/queries";
import { clientIp } from "@/lib/decks/access";
import { cardListIssues, type DeckCardInput } from "@/lib/decks/cards";
import { goalsSchema, type DeckGoals } from "@/lib/decks/goals";
import { isPlayableZone } from "@/lib/decks/playable";
import { toDeckSnapshot } from "@/lib/decks/validation";
import { getAdapter } from "@/lib/games/registry";
import type { CardData, DeckEntry } from "@/lib/games/types";
import {
  buildShell,
  finishShell,
  locksStaples,
  type FillerPick,
  type ShellInput,
  type ShellTotalInput,
} from "@/lib/recommend/autofill";
import { TOTAL_MAX_USD } from "@/lib/recommend/budget";
import { gatherSignals, readCard, type RecommendSnapshot } from "@/lib/recommend/engine";
import { loadEntryFacts, loadFillerRows, loadTournamentSignals } from "@/lib/recommend/queries";
import { rankCandidates } from "@/lib/recommend/rank";
import { shellGoals, skippedByGoals, type ShellGoals } from "@/lib/recommend/shell-goals";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Pool sizes per gather (WAVE2 §W9a): curve pool `ne` base, base pool `eq`. */
const CURVE_POOL = 600;
const CURVE_TOURNAMENT_POOL = 200;
const BASE_POOL = 150;
const BASE_TOURNAMENT_POOL = 100;

const BODY = z.object({
  game: playableGameSchema,
  format: z.string().max(40),
  leaderIds: z.array(z.uuid()).min(1).max(2),
  keep: z
    .array(
      z.object({
        cardId: z.uuid(),
        zone: z.string().max(40),
        qty: z.number().int().min(1).max(99),
      }),
    )
    .max(500)
    .default([]),
  budgetUsd: z.number().positive().max(100_000).optional(),
  seed: z
    .number()
    .int()
    .min(0)
    .max(2 ** 31 - 1)
    .optional(),
  /** The deck's goals (Y6b) — shape-checked against the game below. */
  goals: z.unknown().optional(),
  /** AUTOFILL-OWNED: only cards the asking player owns. Only `true` acts. */
  ownedOnly: z.boolean().optional(),
  /** AUTOFILL-TOTAL: a budget for the whole deck, in dollars (the stored total's own bounds, goals.ts). */
  totalUsd: z.number().positive().max(TOTAL_MAX_USD).optional(),
});

export async function POST(request: NextRequest) {
  const limited = await enforceRateLimit(RATE_LIMITS.deckAutofill(clientIp(request.headers)));
  if (limited) return limited;

  const body = await parseJsonBody(request, BODY);
  if (body instanceof NextResponse) return body;
  const { game, format, leaderIds, keep, budgetUsd } = body;

  const adapter = getAdapter(game);
  const meta = adapter.recommend;
  const autofill = meta?.autofill;
  const curve = meta?.curve;
  if (!meta || !autofill || !curve) {
    return badRequest(`No autofill for ${game}`);
  }

  const seededFormat = findFormat(game, format);
  const formatDef = adapter.formats.find((f) => f.code === format);
  if (!seededFormat || !formatDef) return badRequest(`Unknown format "${format}" for ${game}`);

  const leaderZone = formatDef.zones.find((z) => z.isLeaderZone);
  const mainZone = formatDef.zones.find((z) => z.countsTowardSize && !z.isLeaderZone);
  if (!leaderZone || !mainZone) return badRequest(`Format "${format}" cannot be autofilled`);
  if (keep.some((k) => k.zone === leaderZone.id)) {
    return badRequest(`Leaders go in leaderIds, not keep (zone "${leaderZone.id}")`);
  }
  const aside = keep.find((k) => !isPlayableZone(formatDef, k.zone));
  if (aside) return badRequest(`Zone "${aside.zone}" is not part of the plan`);
  const goals =
    body.goals === undefined || body.goals === null
      ? null
      : goalsSchema(adapter.brackets).safeParse(body.goals);
  if (goals && !goals.success) return badRequest("Invalid goals", goals.error.issues);
  const deckGoals: DeckGoals | null = goals?.data ?? null;
  const brackets = adapter.brackets;
  const targetLevel = brackets ? (deckGoals?.targetLevel ?? null) : null;

  // Only cards I own (AUTOFILL-OWNED): who is asking, read only when the body
  // asks for their cards, after the cheap 400s and before anything is read
  // for the list. No session, or no collection, is a refusal, never a list.
  let ownedBy: string | undefined;
  if (body.ownedOnly === true) {
    const userId = await getSessionUserId(request.headers);
    if (!userId) {
      return noStoreJson(
        { error: "Sign in to build a list from your collection" },
        { status: 401 },
      );
    }
    const limitedPlayer = await enforceRateLimit(RATE_LIMITS.deckAutofillOwned(userId));
    if (limitedPlayer) return limitedPlayer;
    if (!(await hasCollection(userId))) {
      return noStoreJson(
        { error: "This account has no collection to build a list from", reason: "no-collection" },
        { status: 409 },
      );
    }
    ownedBy = userId;
  }
  // The engine's owned hook, spread into both gathers only when set, so any
  // other ask hands them the options it always has.
  const ownedFilter = ownedBy !== undefined ? { ownedBy } : {};
  const fromCollection = ownedBy !== undefined;
  // A price limit says nothing about a card the player already has (decision 5):
  // neither the per-card budget nor the deck total applies to their own cards.
  const perCardUsd = fromCollection ? undefined : budgetUsd;
  const totalUsd = fromCollection ? undefined : body.totalUsd;

  // Server-authoritative facts for every id the client sent (with the
  // bracket flags the goals check reads, where the game declares them).
  const ids = [...new Set([...leaderIds, ...keep.map((k) => k.cardId)])];
  const facts = await loadEntryFacts(GAME_ID[game], ids, brackets?.flagPaths);
  const unknown = ids.filter((id) => !facts.has(id));
  if (unknown.length > 0) return badRequest("Unknown card ids for this game", unknown);

  const entries: DeckCardInput[] = [
    ...leaderIds.map((id) => ({ cardId: id, zone: leaderZone.id, qty: 1, tags: [] })),
    ...keep.map((k) => ({ cardId: k.cardId, zone: k.zone, qty: k.qty, tags: [] })),
  ];
  const structural = cardListIssues(entries, formatDef);
  if (structural.length > 0) return badRequest("Invalid card list", structural);

  const ciMask = leaderIds.reduce((mask, id) => mask | facts.get(id)!.ciMask, 0);
  const snapshot: RecommendSnapshot = {
    gameId: GAME_ID[game],
    formatId: seededFormat.id,
    ciMask,
    leaderIds: [...leaderIds],
    entries: entries.map((e) => ({
      cardId: e.cardId,
      qty: e.qty,
      primaryType: facts.get(e.cardId)!.primaryType,
      costValue: facts.get(e.cardId)!.costValue,
    })),
  };
  const seed = body.seed ?? Math.floor(Math.random() * 2 ** 31);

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
  const countsZones = new Set(formatDef.zones.filter((z) => z.countsTowardSize).map((z) => z.id));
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
      deck: { gameId: adapter.id, formatCode: format, zones },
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
    slots: formatDef.deckSize.min - keptTotal,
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
    fillerRows = await loadFillerRows(GAME_ID[game], seededFormat.id, autofill.base.fillerNames);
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
    draft.fillerNeed > 0
      ? await loadFillerRows(GAME_ID[game], seededFormat.id, autofill.base.fillerNames)
      : [];
  const wires = await loadCardWires(
    [...ids, ...draft.picks.map((p) => p.cardId), ...fillerRows.map((r) => r.id)],
    seededFormat.id,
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
    toDeckSnapshot(adapter.id, formatDef, [...mergedEntries.values()]),
    cardData,
  );

  return noStoreJson({
    game,
    format,
    seed: shell.seed,
    picks: shell.picks,
    groups: shell.groups,
    notes: [...fillerNote, ...shell.notes, ...goalNotes],
    totals: shell.totals,
    issues: validation,
    cards: wires.filter((w) => usedIds.has(w.id)),
    // Said only when asked: any other answer is the shape it always was.
    ...(fromCollection ? { owned: { applied: true } } : {}),
    // AUTOFILL-TOTAL: the whole deck against its total, and only with one.
    ...(shell.deck ? { deck: shell.deck } : {}),
  });
}
