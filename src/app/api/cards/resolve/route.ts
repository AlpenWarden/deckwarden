/**
 * POST /api/cards/resolve — decklist-import name → card resolution (P1.6).
 *
 * Core's half of the adapter contract: adapters only TOKENIZE decklists;
 * resolution happens here via the one shared normalizer. An id pass, then
 * three name passes served by the ci_name_trgm index:
 *   0. exact external_key match for id-shaped tokens — One Piece card ids
 *      (P4.1 / P4.6) and, since R5b, Magic oracle-id uuids (the /c/ CTA)
 *   1. exact name_norm match (ties → most popular, non-preview first)
 *   2. double-faced front-face match ("Fable of the Mirror-Breaker" pastes
 *      resolve to "… // Reflection of Kiki-Jiki")
 *   3. pg_trgm fuzzy → suggestions for the review UI, never auto-picked
 * Results are CardWire-shaped (attrs + image + legality when `format` given)
 * so the editor can drop them straight into its card map.
 *
 * Tokens (DECK-TOKENS): the name passes never return a token-catalog object
 * — 90 token names are also card names (a pasted "Mutavault" is the land)
 * and 105 name several tokens (fifteen Soldiers), so a pasted token line
 * stays a miss rather than a guess. Pass 0 does return them: an oracle id
 * names exactly one object, and the Tokens section's "From your cards"
 * hydrates its keys (a card's `attrs.tokens`) here.
 *
 * Caching intent: dynamic (POST body-driven); responses are no-store — the
 * import dialog is a one-shot flow, not a hot path.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getDb, schema } from "@/db";
import { findFormat, GAME_ID } from "@/db/seed-data";
import { noStoreJson, parseJsonBody } from "@/lib/api/json";
import { playableGameSchema } from "@/lib/api/playable-game";
import { normalizeCardName } from "@/lib/cards/normalize";
import { classifyResolveToken, isBareIdToken } from "@/lib/cards/resolve-token";
import { notTokenSql } from "@/lib/cards/tokens-sql";
import { toWire, wireSelect, type WireRow } from "@/lib/cards/wire";
import { clientIp } from "@/lib/decks/access";
import { fetchLegalityMap } from "@/lib/decks/legality";
import type { LegalityEntry } from "@/lib/games/types";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { escapeLike } from "@/lib/search/name-match";

export const dynamic = "force-dynamic";

const { cardIdentities: ci } = schema;

const BODY = z.object({
  game: playableGameSchema.default("mtg"),
  format: z.string().max(40).optional(),
  names: z.array(z.string().trim().min(1).max(200)).min(1).max(400),
});

/** Bound the per-request fuzzy fan-out; misses beyond it get no suggestions. */
const FUZZY_LIMIT = 50;
const SUGGESTIONS_PER_NAME = 5;

/** Deterministic best row per name: popular first (nulls last), previews last. */
function better(a: WireRow, b: WireRow): WireRow {
  if (a.isPreview !== b.isPreview) return a.isPreview ? b : a;
  const ap = a.popularity ?? Infinity;
  const bp = b.popularity ?? Infinity;
  return bp < ap ? b : a;
}

export async function POST(request: NextRequest) {
  const limited = await enforceRateLimit(RATE_LIMITS.cardResolve(clientIp(request.headers)));
  if (limited) return limited;

  const body = await parseJsonBody(request, BODY);
  if (body instanceof NextResponse) return body;
  const { game, format, names } = body;

  const seededFormat = format ? findFormat(game, format) : undefined;
  if (format && !seededFormat) {
    return noStoreJson({ error: `Unknown format "${format}" for ${game}` }, { status: 400 });
  }

  const db = getDb();
  const gameCond = and(eq(ci.gameId, GAME_ID[game]), eq(ci.isRemoved, false));
  // The name passes' scope: deck cards only (docblock).
  const nameCond = and(gameCond, notTokenSql(ci.attrs));

  const norms = [...new Set(names.map(normalizeCardName))].filter(Boolean);

  // Pass 0: exact external_key match for id-shaped tokens. One Piece
  // identity IS the card id ("OP01-025" — 1,615 duplicate names upstream)
  // and the adapter's parseDecklist emits id tokens, so id-first resolution
  // is the real import path (P4.1); a Limitless export's trailing
  // "(OP12-071)" is authoritative when present (P4.6). Since R5b the pass
  // also takes Magic ORACLE-id uuids — the /c/ hub's "Build with this
  // commander" CTA seeds a commander through the same ?leader= seam /l/
  // has used since P4.6 — and a uuid can never be a card name, so the
  // Magic branch has no false positives. The classifier
  // (src/lib/cards/resolve-token.ts) owns the shapes; keyed by name_norm of
  // the pasted token so the shared per-name lookup below just works.
  const matchByNorm = new Map<string, WireRow>();
  const idTokens = [
    ...new Set(
      names.map((n) => classifyResolveToken(game, n)).filter((k): k is string => k !== null),
    ),
  ];
  if (idTokens.length > 0) {
    const rows = await wireSelect(db).where(and(gameCond, inArray(ci.externalKey, idTokens)));
    const byKey = new Map(rows.map((r) => [r.externalKey, r]));
    for (const input of names) {
      const key = classifyResolveToken(game, input);
      const row = key ? byKey.get(key) : undefined;
      if (row) matchByNorm.set(normalizeCardName(input), row);
    }
  }

  // Pass 1: exact normalized-name match, one query for the whole paste.
  if (norms.length > 0) {
    const rows = await wireSelect(db).where(and(nameCond, inArray(ci.nameNorm, norms)));
    for (const row of rows) {
      const prev = matchByNorm.get(row.nameNorm);
      matchByNorm.set(row.nameNorm, prev ? better(prev, row) : row);
    }
  }

  // Pass 2: double-faced front faces. name_norm folds "//" to a space, so a
  // front-face paste is a strict prefix; confirm the exact face split in JS.
  let misses = norms.filter((n) => !matchByNorm.has(n));
  if (misses.length > 0) {
    const missSet = new Set(misses);
    // Drizzle binds a JS array as one scalar param — build the ARRAY[] literal
    // from individual params so LIKE ANY sees a real text[]. The pasted name
    // is escaped (S4, the audit's resolver note): "%" and "_" survive the
    // normalizer, and unescaped they were wildcards — "_____" (an Unhinged
    // card) matched every five-letter front face and a "%" anything — a
    // wider scan whose false positives only the JS split check threw away.
    const patterns = sql.join(
      misses.map((m) => sql`${escapeLike(m) + " %"}`),
      sql`, `,
    );
    const rows = await wireSelect(db).where(
      and(
        nameCond,
        sql`${ci.name} LIKE '% // %'`,
        sql`${ci.nameNorm} LIKE ANY(ARRAY[${patterns}]::text[])`,
      ),
    );
    for (const row of rows) {
      const frontNorm = normalizeCardName(row.name.split(" // ")[0]);
      if (!missSet.has(frontNorm)) continue;
      const prev = matchByNorm.get(frontNorm);
      matchByNorm.set(frontNorm, prev ? better(prev, row) : row);
    }
    misses = norms.filter((n) => !matchByNorm.has(n));
  }

  // Pass 3: fuzzy suggestions for what's left — review-UI food, never auto-picked.
  // A bare id that matched nothing stays a plain miss (R5b): an id is not a
  // misspelled name, and trgm against "c983338d ae6b …" would only surface junk.
  const bareIdNorms = new Set(names.filter((n) => isBareIdToken(game, n)).map(normalizeCardName));
  const suggestionsByNorm = new Map<string, WireRow[]>();
  await Promise.all(
    misses
      .filter((miss) => !bareIdNorms.has(miss))
      .slice(0, FUZZY_LIMIT)
      .map(async (miss) => {
        const rows = await wireSelect(db)
          .where(and(nameCond, sql`${ci.nameNorm} % ${miss}`))
          .orderBy(
            sql`similarity(${ci.nameNorm}, ${miss}) DESC`,
            sql`${ci.popularity} ASC NULLS LAST`,
          )
          .limit(SUGGESTIONS_PER_NAME);
        if (rows.length > 0) suggestionsByNorm.set(miss, rows);
      }),
  );

  const allIds = [
    ...new Set(
      [...matchByNorm.values(), ...[...suggestionsByNorm.values()].flat()].map((r) => r.id),
    ),
  ];
  const legality = seededFormat
    ? await fetchLegalityMap(seededFormat.id, allIds)
    : new Map<string, LegalityEntry[]>();

  const results = names.map((input) => {
    const norm = normalizeCardName(input);
    const match = matchByNorm.get(norm) ?? null;
    return {
      input,
      match: match ? toWire(match, legality) : null,
      suggestions: (suggestionsByNorm.get(norm) ?? []).map((r) => toWire(r, legality)),
    };
  });

  return noStoreJson({ results });
}
