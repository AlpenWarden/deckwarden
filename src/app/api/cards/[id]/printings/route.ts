/**
 * GET /api/cards/[id]/printings — the gallery's long tail (W5, WAVE2.md D4):
 * `{ printings: GalleryPrinting[], total, truncated }`, newest first, capped
 * at API_PRINTINGS_CAP rows. The card page inlines the first hundred; "Show
 * all" fetches this, and the cap IS the pagination ("Showing 250 of N —
 * newest first"). Slim rows only — the client derives image URLs from the
 * printing id (`imageOverride` rides along when non-null).
 *
 * Order of business: validate the id (400) → the card must exist and not be
 * removed (404) → removed printings are excluded (they don't exist for the
 * gallery, the art route's stance) → newest first through `cp_by_identity`,
 * `id` as the tiebreak so the capped window is deterministic.
 *
 * Caching intent: dynamic rendering with an hour at the edge and a day of
 * stale-while-revalidate — printings change once nightly at ingest, prices
 * too, and an hour of staleness on a gallery tail is invisible. 404s get the
 * miss cache (ids are stable; a card that appears at the next nightly heals
 * within the hour). 400s carry no cache header. No rate limit: a GET bounded
 * by real card ids costing two indexed reads, with no upstream call behind
 * it, is not the resolve route's shape.
 *
 * `?id=<printing id>` answers ONE printing instead, `{ printing }` (LATER
 * row 88): the cap keeps a basic land's oldest printings out of the list for
 * good, and every older set's tile deep-links one of them, so the gallery
 * asks for the one row the capped list did not hold. A request without `id`
 * is the list, exactly as before. Order of business with it: the two ids are
 * validated (400) → the card as above (404) → the printing by its primary
 * key, and only as this card's and not removed, so another card's printing
 * id is "Printing not found for this card" (404, the art route's words) and
 * never a row. Caching intent: the same as the list's, for the same reason
 * (the hit an hour at the edge with a day of stale-while-revalidate, the
 * miss under the miss cache so a printing that arrives at the next nightly
 * heals within the hour); the query string is part of the CDN's key, so a
 * lookup and the list never answer for each other. Still no rate limit: the
 * card's read and one primary-key read, nothing upstream.
 */
import { and, count, eq, sql } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getDb, schema } from "@/db";
import { API_PRINTINGS_CAP, toGalleryPrinting } from "@/lib/cards/printings";

export const dynamic = "force-dynamic";

const PARAMS = z.object({ id: z.uuid() });
/** Present = the one-printing lookup; any other query key is ignored, as it always was. */
const QUERY = z.object({ id: z.uuid().optional() });

const HIT_CACHE = { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" };
const MISS_CACHE = { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=3600" };

export async function GET(request: NextRequest, ctx: RouteContext<"/api/cards/[id]/printings">) {
  const params = PARAMS.safeParse(await ctx.params);
  if (!params.success) {
    return NextResponse.json(
      { error: "Invalid card id", issues: params.error.issues },
      { status: 400 },
    );
  }
  const query = QUERY.safeParse({ id: request.nextUrl.searchParams.get("id") ?? undefined });
  if (!query.success) {
    return NextResponse.json(
      { error: "Invalid printing id", issues: query.error.issues },
      { status: 400 },
    );
  }

  const { cardIdentities, cardPrintings, sets } = schema;
  const db = getDb();
  const [card] = await db
    .select({ id: cardIdentities.id })
    .from(cardIdentities)
    .where(and(eq(cardIdentities.id, params.data.id), eq(cardIdentities.isRemoved, false)))
    .limit(1);
  if (!card) {
    return NextResponse.json({ error: "Card not found" }, { status: 404, headers: MISS_CACHE });
  }

  const notRemoved = and(
    eq(cardPrintings.cardIdentityId, card.id),
    eq(cardPrintings.isRemoved, false),
  );
  const columns = {
    id: cardPrintings.id,
    setCode: sets.code,
    setName: sets.name,
    collectorNumber: cardPrintings.collectorNumber,
    rarity: cardPrintings.rarity,
    releasedAt: cardPrintings.releasedAt,
    isDefault: cardPrintings.isDefault,
    hasBack: cardPrintings.hasBack,
    prices: cardPrintings.prices,
    imageOverride: cardPrintings.imageOverride,
  };

  // The one-printing lookup (LATER row 88): this card's, not removed, or 404.
  if (query.data.id) {
    const [row] = await db
      .select(columns)
      .from(cardPrintings)
      .innerJoin(sets, eq(sets.id, cardPrintings.setId))
      .where(and(eq(cardPrintings.id, query.data.id), notRemoved))
      .limit(1);
    if (!row) {
      return NextResponse.json(
        { error: "Printing not found for this card" },
        { status: 404, headers: MISS_CACHE },
      );
    }
    return NextResponse.json({ printing: toGalleryPrinting(row) }, { headers: HIT_CACHE });
  }

  const [rows, [{ total }]] = await Promise.all([
    db
      .select(columns)
      .from(cardPrintings)
      .innerJoin(sets, eq(sets.id, cardPrintings.setId))
      .where(notRemoved)
      .orderBy(sql`${cardPrintings.releasedAt} desc nulls last`, cardPrintings.id)
      .limit(API_PRINTINGS_CAP),
    db.select({ total: count() }).from(cardPrintings).where(notRemoved),
  ]);

  return NextResponse.json(
    {
      printings: rows.map(toGalleryPrinting),
      total,
      truncated: total > API_PRINTINGS_CAP,
    },
    { headers: HIT_CACHE },
  );
}
