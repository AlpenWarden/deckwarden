/**
 * The games a deck can be built for today, by id: the one list. A game is
 * playable when it has an adapter, and both places that used to spell these
 * ids read them from here: the registry's adapter map is checked against
 * this tuple (registry.ts), and the routes that take a `game` accept exactly
 * these (src/lib/api/playable-game.ts). So a new game is added here once.
 * The registry then fails to compile until its adapter is registered, and
 * every route takes the id from that moment, none earlier and none later.
 * Before this file eleven route schemas each spelled the two ids themselves,
 * beside the registry's own list, and a game could have worked on one route
 * and failed validation on another.
 *
 * `GameId` (types.ts) is wider on purpose: it also names azuki, which is
 * seeded and typed but has no adapter. It is not here, so no route takes it
 * (LATER.md: the azuki row).
 *
 * No runtime import, and none may be added. The routes that check a `game`
 * and never touch an adapter (the name suggestions, the import resolver)
 * load this file through the shared schema, and it must not bring the
 * adapters with it. The registry imports this file, never the reverse.
 */
import type { GameId } from "./types";

export const PLAYABLE_GAME_IDS = ["mtg", "optcg"] as const satisfies readonly GameId[];

/** A game with an adapter today: `GameId` minus the ones only typed and seeded. */
export type PlayableGameId = (typeof PLAYABLE_GAME_IDS)[number];
