/**
 * /u/[username] — public profile (P2.2): avatar, display name, public
 * folders, public decks. Shows exactly what the public sees — no owner-only
 * extras beyond a "this is you" management hint — so nobody has to wonder
 * what their profile leaks; management lives on /account. The page exists
 * only after its owner chose a username (the publish opt-in).
 *
 * Caching intent: force-dynamic, same reasoning as /d/[publicId]: a deck or
 * folder flipped private must vanish from here immediately, and profile
 * renders are two indexed queries.
 *
 * Visibility rules: decks listed only when public (unlisted = not browsable);
 * folders only when public, and their deck counts count only non-private
 * decks — the number a visitor will actually find on the folder page.
 *
 * R5b: the deck rows are R5a's DeckTiles, read through the joined collection
 * select (one statement, the tile printings aboard) — no byline, the page
 * is the author's. Folders stay rows (folders are not decks).
 *
 * P2.9 round 2: the avatar is UserAvatar — a stored provider URL that has
 * gone stale shows the initial instead of an empty ring. X5: it shows the
 * chosen picture, and card art carries its credit under the handle.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { DeckTile, DeckTileGrid } from "@/components/deck/deck-tile";
import { EmptyState } from "@/components/empty-state";
import { AvatarCredit, UserAvatar } from "@/components/profile/user-avatar";
import { getDb, schema } from "@/db";
import { getSessionUserId } from "@/lib/auth";
import { deckCollection } from "@/lib/decks/collections";
import { joinedLabel } from "@/lib/decks/display";
import { rowPrinting, tileFromDeck } from "@/lib/decks/tiles";
import { parseAvatarChoice } from "@/lib/profile/avatar";
import { isUsernameShaped } from "@/lib/profile/username";

export const dynamic = "force-dynamic";

const getProfile = cache(async (raw: string) => {
  // Usernames are ASCII slugs; anything else can't match and skips the query.
  if (!isUsernameShaped(raw)) return null;
  const [user] = await getDb()
    .select({
      id: schema.users.id,
      name: schema.users.name,
      image: schema.users.image,
      avatar: schema.users.avatar,
      username: schema.users.username,
      createdAt: schema.users.createdAt,
    })
    .from(schema.users)
    .where(eq(schema.users.username, raw.toLowerCase()))
    .limit(1);
  return user ?? null;
});

export async function generateMetadata({ params }: PageProps<"/u/[username]">): Promise<Metadata> {
  const { username } = await params;
  const user = await getProfile(username);
  if (!user) return { title: "Profile" };
  const title = `${user.name} (@${user.username})`;
  const description = `${user.name}'s public decks on Deckwarden.`;
  return {
    title,
    description,
    // user.username is the stored lowercase form — canonicalizes any cased URL.
    alternates: { canonical: `/u/${user.username}` },
    openGraph: { title, description, type: "profile" },
  };
}

export default async function ProfilePage({ params }: PageProps<"/u/[username]">) {
  const { username } = await params;
  const user = await getProfile(username);
  if (!user) notFound();
  const avatar = parseAvatarChoice(user.avatar);

  const db = getDb();
  const [decks, folders, sessionUserId] = await Promise.all([
    deckCollection()
      .where(and(eq(schema.decks.userId, user.id), eq(schema.decks.visibility, "public")))
      .orderBy(desc(schema.decks.updatedAt))
      .limit(100),
    db
      .select({
        publicId: schema.deckFolders.publicId,
        name: schema.deckFolders.name,
        deckCount: sql<number>`count(${schema.decks.id})::int`,
      })
      .from(schema.deckFolders)
      .leftJoin(
        schema.decks,
        // S6 (L5): the count a visitor sees is the count they can open —
        // public decks only, as the folder page lists them.
        and(
          eq(schema.decks.folderId, schema.deckFolders.id),
          eq(schema.decks.visibility, "public"),
        ),
      )
      .where(
        and(eq(schema.deckFolders.userId, user.id), eq(schema.deckFolders.visibility, "public")),
      )
      .groupBy(schema.deckFolders.id)
      .orderBy(sql`lower(${schema.deckFolders.name})`),
    getSessionUserId(await headers()),
  ]);

  return (
    <main id="main" className="max-w-reading mx-auto w-full flex-1 px-4 py-12">
      <section className="flex items-center gap-4">
        {/* "Just my initial" keeps the provider URL on the server: a client prop is sent. */}
        <UserAvatar
          name={user.name}
          image={avatar?.kind === "initial" ? null : user.image}
          avatar={avatar}
          size={64}
        />
        <div className="min-w-0">
          <h1 className="type-title truncate">{user.name}</h1>
          <p className="text-muted-foreground truncate text-sm">
            @{user.username} · Joined {joinedLabel(user.createdAt)}
          </p>
          <AvatarCredit avatar={avatar} />
        </div>
      </section>

      {sessionUserId === user.id && (
        <p className="text-muted-foreground mt-4 rounded-lg border px-3 py-2 text-sm">
          This is your public profile. Only public decks and folders appear here. Manage them in{" "}
          <Link href="/account" className="underline">
            your account
          </Link>
          .
        </p>
      )}

      {folders.length > 0 && (
        <section aria-label="Public folders" className="mt-8 space-y-3">
          <h2 className="text-muted-foreground type-eyebrow">Folders</h2>
          <ul className="divide-y rounded-lg border">
            {folders.map((folder) => (
              <li key={folder.publicId}>
                <Link
                  href={`/f/${folder.publicId}`}
                  className="flex items-center justify-between gap-3 px-3 py-2 hover:underline"
                >
                  <span className="truncate text-sm font-medium">{folder.name}</span>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                    {folder.deckCount === 1 ? "1 deck" : `${folder.deckCount} decks`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Public decks" className="mt-8 space-y-3">
        <h2 className="text-muted-foreground type-eyebrow">Public decks</h2>
        {decks.length === 0 ? (
          <EmptyState mark title="No public decks yet." />
        ) : (
          <DeckTileGrid>
            {decks.map((deck) => (
              <DeckTile
                key={deck.id}
                tile={tileFromDeck(deck, rowPrinting(deck), {
                  href: `/d/${deck.publicId}`,
                  byline: false,
                })}
              />
            ))}
          </DeckTileGrid>
        )}
      </section>
    </main>
  );
}
