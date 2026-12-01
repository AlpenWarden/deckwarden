/**
 * The `game` field of a request as zod checks it: one of the playable games
 * (src/lib/games/playable-ids.ts). Every route that takes a `game` builds
 * its schema on this, so all of them refuse the same ids with the same
 * issue. What stays each route's own: whether the field is required or has
 * a default (`playableGameSchema.default("mtg")`), and the 400 it wraps the
 * issue in.
 *
 * Lives here beside json.ts, not in the registry, for the reason json.ts
 * gives for itself: a route that only checks its input should not load what
 * it does not use. A schema exported from registry.ts would make every
 * route that validates a `game` import both adapters, and two of them
 * (cards/suggest and cards/resolve) import none. This module imports zod and
 * the tuple, nothing else.
 */
import { z } from "zod";

import { PLAYABLE_GAME_IDS } from "@/lib/games/playable-ids";

export const playableGameSchema = z.enum(PLAYABLE_GAME_IDS);
