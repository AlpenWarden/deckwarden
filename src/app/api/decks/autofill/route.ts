/**
 * POST /api/decks/autofill (W9a) — the starter-shell engine's API. Takes a
 * SNAPSHOT (game, format, leaders, kept cards as ids), returns a planned
 * shell with evidence on every pick, and **writes nothing** — the W9b
 * review sheet renders the plan and applying it goes through the editor's
 * normal autosave path. Draft-safe by construction: no deck row needed.
 *
 * This file is the endpoint: the limiters, the body's shape, every refusal,
 * the session read behind `ownedOnly`, the entry facts the ids are checked
 * against, the seed's roll and the answer's JSON. Planning the shell (the
 * two gathers, the ranking, the planner, the fillers, the wires and the
 * adapter's verdict on the list) is `planAutofill` in
 * src/lib/recommend/autofill-service.ts, which is handed the checked ask.
 * The paragraphs below say what each option means to a caller; that module
 * runs them.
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
 * its weakest sampled picks, from the pools already gathered for it, so the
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
 * which is why the fillers are read before the plan then and after it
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
import { hasCollection } from "@/lib/collection/owned";
import { clientIp } from "@/lib/decks/access";
import { cardListIssues, type DeckCardInput } from "@/lib/decks/cards";
import { goalsSchema, type DeckGoals } from "@/lib/decks/goals";
import { isPlayableZone } from "@/lib/decks/playable";
import { getAdapter } from "@/lib/games/registry";
import { planAutofill } from "@/lib/recommend/autofill-service";
import { TOTAL_MAX_USD } from "@/lib/recommend/budget";
import { loadEntryFacts } from "@/lib/recommend/queries";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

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

  // The ask is checked; the rest is the plan. The seed is rolled here, so the
  // service is handed one and the same ask always plans the same list.
  const plan = await planAutofill({
    adapter,
    meta,
    autofill,
    curve,
    gameId: GAME_ID[game],
    formatId: seededFormat.id,
    format: formatDef,
    leaderZone,
    mainZone,
    leaderIds,
    keep,
    entries,
    ids,
    facts,
    goals: deckGoals,
    seed: body.seed ?? Math.floor(Math.random() * 2 ** 31),
    budgetUsd,
    totalUsd: body.totalUsd,
    ownedBy,
  });

  return noStoreJson({
    game,
    format,
    seed: plan.seed,
    picks: plan.picks,
    groups: plan.groups,
    notes: plan.notes,
    totals: plan.totals,
    issues: plan.issues,
    cards: plan.cards,
    // Said only when asked: any other answer is the shape it always was.
    ...(ownedBy !== undefined ? { owned: { applied: true } } : {}),
    // AUTOFILL-TOTAL: the whole deck against its total, and only with one.
    ...(plan.deck ? { deck: plan.deck } : {}),
  });
}
