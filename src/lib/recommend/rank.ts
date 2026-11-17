/**
 * Pure recommendation ranking (P3.1) — no IO, game-ignorant. Game knowledge
 * arrives through the adapter's RecommendMeta (what popularity means, the
 * editorial curve template, combo phrasing); this module owns the shared
 * machine: weighting, evidence assembly, confidence, ordering.
 *
 * Cold-start honesty (the ranking-side application of the plan's rule): a
 * missing signal contributes NOTHING — no fabricated neutral midpoints — and
 * the surviving evidence carries confidence that says what the data can
 * actually support. A candidate with no evidence at all is dropped: a bare
 * score is not a recommendation.
 *
 * Determinism: same input → same output. Ties break by popularity (asc,
 * nulls last), then name, then id.
 *
 * COMMANDER-FIT: the list's themes are the fifth signal and the only one
 * that reads the deck in front of it. A candidate carrying a theme's word
 * scores that theme's pull (its strength, scaled by how much the word says
 * of a card outside the list), and its line LEADS the evidence — it is the
 * reason this card is here for this list, where the lines after it would
 * say the same of any list in these colors. Callers that hand in no themes
 * (Autofill, Swap Lab) get the order they always got: the four older
 * weights keep their ratios, so a list without themes is ranked as before.
 *
 * CURVE-GAP: how a curve gap weighs is the caller's ask too (`curveGap`).
 * Suggestions ask for the cards missing; a caller that asks for nothing
 * (Autofill's pools) gets the bucket's own share, the gap it always had,
 * so a seed still plans the shell it planned.
 */
import type { CurveCardInput, DeckTheme, RecommendMeta } from "@/lib/games/types";
import { themeConfidence, themeOf, themePull } from "./themes";
import type {
  CandidateCard,
  CandidateCombo,
  Confidence,
  Recommendation,
  RecommendationEvidence,
} from "./types";

/**
 * Signal weights (sum 1). Tournaments tie popularity at the top (P3.8):
 * measured play with the deck's EXACT commander set is deck-specific where
 * edhrec_rank is global — but it covers only ~990 commander sets, so global
 * popularity keeps equal footing rather than being demoted below a signal
 * most decks won't have. Combos outrank curve because "completes a combo
 * with your cards" is deck-specific where the curve template is editorial.
 * (P3.1 shipped without tournaments at .45/.35/.20; the P3.8 rebalance takes
 * proportionally from all three.)
 */
const BEFORE_THEMES = { popularity: 0.3, tournaments: 0.3, combos: 0.25, curve: 0.15 } as const;

/**
 * The themes' seat (COMMANDER-FIT), set on the precons (2026-11-16, the dev
 * branch, two seeds): ten nonland cards held out of each list, and how
 * often Suggestions' 25 rows bring them back. On the 66 lists built around
 * a subtype, 0.4 % of the held-out theme cards came back without the signal
 * and 2.7 % of all the held-out cards; at .25, 28.3 % and 11.1 %, with 16
 * of the 25 rows carrying the theme (the second seed: 0.9 to 27.8 %, and
 * 3.8 to 11.3 %). .3 brings back 13.2 % and .4 13.6 %, with the theme on 19
 * and 23 of the rows: past .25 the older signals leave a typal list almost
 * entirely, a cost the precons can't see — they hold few of the staples
 * those signals are good at (4.0 % of the other held-out cards came back
 * even before). .25 takes three quarters of the gain there is (8.4 of 10.9
 * points) and keeps the older signals a third of the list. The 85 lists
 * read for no theme are ranked as before, card for card.
 *
 * Read again with the curve gap weighed by the cards missing (CURVE-GAP,
 * the same lists and seeds), since the weight was set with the 0-mana rows
 * standing. At .25 Suggestions' 25 rows now bring back 37.1 % and 34.6 % of
 * the held-out theme cards and 14.1 % and 13.7 % of all the held-out cards,
 * with the theme on 18.4 and 17.5 rows. .3 brings back 14.2 % and 13.8 %,
 * .35 14.1 % and 13.8 %, with the theme on 20.8 and 22.7 rows (the second
 * seed: 20.1 and 21.8); .2 only 11.8 % and 12.1 %. So .25 is no longer
 * three quarters of the gain but nearly all of it: past it the theme takes
 * two to four more rows for a tenth of a point. It stays. (The lists read
 * for no theme move with the curve now, not with this weight.)
 */
export const THEME_WEIGHT = 0.25;

const REST = 1 - THEME_WEIGHT;

export const WEIGHTS = {
  popularity: BEFORE_THEMES.popularity * REST,
  tournaments: BEFORE_THEMES.tournaments * REST,
  combos: BEFORE_THEMES.combos * REST,
  curve: BEFORE_THEMES.curve * REST,
  themes: THEME_WEIGHT,
} as const;

/** Rank at which the popularity signal reads 0.5 (rank 1 ≈ 1.0, 10k ≈ 0.17). */
export const POPULARITY_PIVOT = 2000;

/**
 * Below this many curve-relevant deck cards, curve deficits are mostly
 * vacuous (everything is a gap), so curve evidence degrades to "low".
 */
export const CURVE_CONFIDENCE_FLOOR = 10;

/**
 * How a curve gap weighs (CURVE-GAP), in [0, 1] of the curve's seat.
 *
 * - "share": the bucket's own shortfall, missing over target — P3.1's
 *   measure, and what a caller that asks for nothing still gets. A small
 *   bucket overstates: Magic's template keeps two slots at mana value 0, so
 *   a list with no 0-mana card read a 100 % gap there, where thirteen cards
 *   short at mana value 2 reads the same 100 %.
 * - "cards": the cards missing, against the template's widest bucket. Two
 *   cards short is the same gap wherever it is, and only the widest bucket,
 *   empty, is the whole seat; the widest buckets read exactly as they did.
 *
 * Measured for Suggestions on the precons (2026-11-16, the dev branch, the
 * 174 distinct lists whole): by share 4.8 of the 25 rows were 0-mana spells
 * and 2.2 were lands, nearly all of them lands typed under another type,
 * which the curve read as spells at mana value 0; 111 lists had five or
 * more such rows, and the same cards filled them (Lotus Petal on 129 lists,
 * Chrome Mox on 118, Urza's Saga on 115). By cards: 0.6 and 0.7, five or
 * more on 21 lists, and one row in all is a land typed under another type,
 * there for its rank alone. With ten nonland cards held out of each list
 * (two seeds), Suggestions' 25 rows bring back 14.1 % and 13.7 % of them on
 * the lists built around a subtype (11.1 % and 11.3 % by share), and 5.2 %
 * and 3.5 % on the lists read for no theme (3.1 % and 2.4 %).
 *
 * The 0.7 lands were fetch and shock lands, nearly all on a tournament
 * line: they sat just under the rows the overstated gaps had held up, and
 * nothing here can judge a land. Suggestions now leave a land out unless a
 * combo with the list speaks for it (the engine's `offered`, the owner's
 * call on LATER row 487), which is the engine's rule and no part of the
 * ranker: six land rows are left on the 174 lists, each on a combo line,
 * with 0.7 0-mana spells per list and five or more of them on 9 lists.
 *
 * Why the widest bucket. It is the yardstick under which no gap weighs
 * more than it did by share and the widest buckets' weigh the same: the
 * change only takes weight from the small buckets, and a list with next to
 * nothing in it is answered as it was. A smaller yardstick (8 cards)
 * weighs a gap in the middle of the curve more than it ever did, and
 * brings back fewer held-out cards on the typal lists (12.7 % and 13.1 %).
 * When it was chosen the curve was also what kept a list's rows spells:
 * with every gap a sixty-second, or with no curve at all, 2.7 and 3.9 of
 * the 25 rows were lands. That reason went with the lands. Read again with
 * them left out, the hold-out likes a weaker curve on the lists read for
 * no theme (the whole template brings back 5.8 % and 5.1 %, no curve 6.0 %
 * and 6.0 %, the widest bucket 5.2 % and 3.6 %) and the widest bucket on
 * the lists built around a card type (10.9 % and 9.5 % against 10.0 % and
 * 8.2 %), where it also holds the 0-mana spells to one row in 25 against
 * two. A precon is short of the template only at mana values 0 and 1, so
 * that yardstick marks down any pull toward the cheap slots, and cannot
 * set the scale (LATER row 491).
 */
export type CurveGap = "cards" | "share";

/** A bucket's gap by either measure; 0 = at or over its target, or no target at all. */
export function curveGap(
  buckets: readonly number[],
  idx: number,
  current: number,
  by: CurveGap,
): number {
  const target = buckets[idx] ?? 0;
  const missing = Math.max(0, target - current);
  if (missing === 0) return 0;
  // missing > 0 means target > 0, and the widest bucket is at least the target.
  return by === "share" ? missing / target : missing / Math.max(...buckets);
}

/** Evidence entries per candidate from combos (the count still scores fully). */
export const COMBO_EVIDENCE_CAP = 3;

/**
 * Sample-size shrink for the tournament share: score = share × n/(n+K)
 * where n is the commander set's aggregated list count. A 100% share from 2
 * lists scores 0.17, from 90 lists 0.9 — small samples still surface (their
 * single list is real data) but can't outrank measured consensus.
 */
export const TOURNAMENT_SHRINK_K = 10;

/** Tournament evidence confidence from the sample size (the denominator). */
export function tournamentConfidence(ofLists: number): Confidence {
  if (ofLists >= 20) return "high";
  if (ofLists >= 5) return "medium";
  return "low";
}

/** How often a candidate appears with the deck's exact commander set. */
export interface TournamentSignal {
  lists: number;
  top4: number;
}

/** The commander set's aggregate context (null = no aggregated lists — honest absence). */
export interface TournamentContext {
  commanderNames: string[];
  /** Total aggregated lists for the set (the share's denominator). */
  lists: number;
  /** ISO date of the set's first aggregated event. */
  since: string | null;
}

const CONFIDENCE_ORDER: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/** Max over evidence entries' confidence (shared with cuts.ts). */
export function maxConfidence(entries: readonly RecommendationEvidence[]): Confidence {
  let best: Confidence = "low";
  for (const e of entries) {
    if (CONFIDENCE_ORDER[e.confidence] > CONFIDENCE_ORDER[best]) best = e.confidence;
  }
  return best;
}

/** Monotonic rank → [0, 1]; lower rank (more played) scores higher. */
export function popularityScore(rank: number): number {
  return 1 / (1 + rank / POPULARITY_PIVOT);
}

/** One completed combo is already a strong signal; more saturate quickly. */
export function comboScore(comboCount: number): number {
  if (comboCount <= 0) return 0;
  return Math.min(1, 0.7 + 0.1 * (comboCount - 1));
}

export interface DeckCurve {
  /** Current qty-weighted counts per template bucket. */
  counts: number[];
  /** Total curve-relevant cards (what CURVE_CONFIDENCE_FLOOR measures). */
  total: number;
}

/** The deck's current curve, bucketed by the adapter's own predicate. */
export function deckCurve(
  deckCards: readonly { card: CurveCardInput; qty: number }[],
  curve: NonNullable<RecommendMeta["curve"]>,
): DeckCurve {
  const counts = new Array<number>(curve.buckets.length).fill(0);
  let total = 0;
  for (const { card, qty } of deckCards) {
    const bucket = curve.bucketOf(card);
    if (bucket === null) continue;
    counts[Math.min(bucket, counts.length - 1)] += qty;
    total += qty;
  }
  return { counts, total };
}

const bucketLabel = (i: number, len: number) => (i === len - 1 ? `${i}+` : String(i));

export interface RankInput {
  meta: RecommendMeta;
  /** The deck's current cards (all zones), for curve state. */
  deckCards: readonly { card: CurveCardInput; qty: number }[];
  /** Filtered candidate pool (already deduplicated by the caller). */
  candidates: readonly CandidateCard[];
  /** Combo participation per candidate id (empty map = no combo signal). */
  combosByCandidate: ReadonlyMap<string, readonly CandidateCombo[]>;
  /**
   * Tournament play per candidate id (P3.8). Both absent/empty when the
   * deck's commander set has no aggregated lists — candidates then get no
   * tournament evidence at all, never a neutral filler score.
   */
  tournamentsByCandidate?: ReadonlyMap<string, TournamentSignal>;
  tournamentContext?: TournamentContext | null;
  /**
   * The list's themes (COMMANDER-FIT), strongest first, matched against
   * each candidate's `themeText`. Absent or empty = no theme evidence — a
   * list read for none, or a caller that doesn't read them.
   */
  themes?: readonly DeckTheme[];
  /**
   * How a curve gap weighs (CURVE-GAP, see CurveGap). Absent = "share", the
   * gap every caller got before; Suggestions ask for "cards".
   */
  curveGap?: CurveGap;
}

export function rankCandidates(input: RankInput): Recommendation[] {
  const { meta, candidates, combosByCandidate } = input;
  const curveState = meta.curve ? deckCurve(input.deckCards, meta.curve) : null;

  const ranked: Recommendation[] = [];
  for (const cand of candidates) {
    const evidence: RecommendationEvidence[] = [];
    let score = 0;

    // The list's own reason leads (see the module doc).
    const theme =
      meta.themes && input.themes ? themeOf(meta.themes, input.themes, cand.themeText) : null;
    if (meta.themes && theme) {
      const { why, howOften } = meta.themes.evidence(theme);
      evidence.push({
        source: meta.themes.source,
        why,
        with: [],
        howOften,
        confidence: themeConfidence(theme),
      });
      score += WEIGHTS.themes * themePull(theme);
    }

    if (meta.popularity && cand.popularity !== null) {
      const { why, howOften } = meta.popularity.evidence(cand.popularity);
      evidence.push({
        source: meta.popularity.source,
        why,
        with: [],
        howOften,
        confidence: "high",
      });
      score += WEIGHTS.popularity * popularityScore(cand.popularity);
    }

    const tournament = input.tournamentsByCandidate?.get(cand.id);
    const tCtx = input.tournamentContext;
    if (meta.tournaments && tournament && tCtx && tCtx.lists > 0) {
      const share = Math.min(1, tournament.lists / tCtx.lists);
      const { why, howOften } = meta.tournaments.evidence({
        commanderNames: tCtx.commanderNames,
        lists: tournament.lists,
        ofLists: tCtx.lists,
        share,
        top4: tournament.top4,
        since: tCtx.since,
      });
      evidence.push({
        source: meta.tournaments.source,
        why,
        with: [],
        howOften,
        confidence: tournamentConfidence(tCtx.lists),
      });
      score += WEIGHTS.tournaments * share * (tCtx.lists / (tCtx.lists + TOURNAMENT_SHRINK_K));
    }

    const combos = combosByCandidate.get(cand.id) ?? [];
    if (meta.combos && combos.length > 0) {
      for (const combo of combos.slice(0, COMBO_EVIDENCE_CAP)) {
        const { why, howOften } = meta.combos.evidence({
          withNames: combo.withPieces.map((p) => p.name),
          results: combo.results,
          templates: combo.templates,
          popularity: combo.popularity,
        });
        evidence.push({
          source: meta.combos.source,
          why,
          with: [...combo.withPieces],
          howOften,
          // An unranked combo is real but unproven — degrade, don't hide.
          confidence: combo.popularity !== null ? "high" : "low",
        });
      }
      score += WEIGHTS.combos * comboScore(combos.length);
    }

    if (meta.curve && curveState) {
      const bucket = meta.curve.bucketOf(cand);
      if (bucket !== null) {
        const idx = Math.min(bucket, meta.curve.buckets.length - 1);
        const target = meta.curve.buckets[idx];
        const current = curveState.counts[idx];
        const deficit = curveGap(meta.curve.buckets, idx, current, input.curveGap ?? "share");
        // A full bucket is no reason to recommend — evidence only for real gaps.
        if (deficit > 0) {
          const { why } = meta.curve.evidence({
            bucketLabel: bucketLabel(idx, meta.curve.buckets.length),
            current,
            target,
          });
          evidence.push({
            source: meta.curve.source,
            why,
            with: [],
            howOften: null, // editorial template — there is no frequency to report
            confidence: curveState.total >= CURVE_CONFIDENCE_FLOOR ? "medium" : "low",
          });
          score += WEIGHTS.curve * deficit;
        }
      }
    }

    if (evidence.length === 0) continue; // no evidence, no recommendation

    ranked.push({
      cardId: cand.id,
      name: cand.name,
      primaryType: cand.primaryType,
      costValue: cand.costValue,
      ciMask: cand.ciMask,
      cheapestUsd: cand.cheapestUsd,
      popularity: cand.popularity,
      score,
      confidence: maxConfidence(evidence),
      evidence,
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ap = a.popularity ?? Number.MAX_SAFE_INTEGER;
    const bp = b.popularity ?? Number.MAX_SAFE_INTEGER;
    if (ap !== bp) return ap - bp;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0;
  });
  return ranked;
}
