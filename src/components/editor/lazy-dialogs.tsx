"use client";

/**
 * History and Games… on demand (2026-11-30, the reviewed plan's finding 5).
 * Both dialogs open from the editor's More menu, a few times a session at
 * most, and both were static imports of deck-editor.tsx, so every editor
 * load paid for them. They are their own chunks now, fetched when the More
 * menu opens on a saved deck (`preload`, as the share page and /account do
 * for "Log a game", log-game-door.tsx) so that the first open is ready by
 * the time a hand reaches the item.
 *
 * Why not `next/dynamic` here, as log-game-door.tsx uses: the editor holds a
 * player's work, and a chunk can fail to arrive (a connection that dropped,
 * a tab left open across a deploy). `next/dynamic` is React.lazy, which
 * throws that failure into the nearest error boundary, the editor with it,
 * and keeps the rejection for good, so the dialog could never open again
 * without a reload. `createLazyDialog` asks again on the next open and
 * hands the failure to the caller, which closes the dialog and says so; the
 * editor and its list stay as they were. After a dropped connection the
 * next open fetches the chunk. In a tab left open across a deploy the old
 * build's chunk is gone, so every open fails until the page is reloaded,
 * which the caller's sentence names.
 *
 * Until the chunk arrives the component renders nothing: the menu has
 * closed, focus is back on More, and the dialog takes it when it mounts.
 * That wait is not shown and has no timeout of its own: the editor stays
 * usable (its `/` and `?` keys are off, a dialog being open), and a request
 * that stalls holds that state for as long as the browser lets it
 * (LATER.md; the independent review of 2026-11-30). With the preload it
 * measured a tenth to a fifth of a second on Slow 4G when the item is
 * pressed the instant the menu opens. Once loaded, every later open renders
 * on its first commit.
 */
import { useEffect, useState, type ComponentProps, type ComponentType } from "react";

import type { GamesDialog } from "@/components/editor/games-dialog";
import type { HistoryDialog } from "@/components/editor/history-dialog";

export interface LazyDialog<P> {
  /** The dialog, once its chunk is here; nothing before. `onLoadFailed` fires when the chunk could not be fetched. */
  Dialog: ComponentType<P & { onLoadFailed: () => void }>;
  /** Fetch the chunk now (cached: later calls, and the mount, reuse it). A failure is kept for the open to report. */
  preload: () => void;
}

/**
 * A dialog whose module is fetched on demand. `load` is the dynamic import
 * and `pick` names the component in it. One fetch at a time; a fetch that
 * failed is forgotten, so the next open (or preload) tries again.
 */
export function createLazyDialog<M, P extends object>(
  load: () => Promise<M>,
  pick: (module: M) => ComponentType<P>,
): LazyDialog<P> {
  let pending: Promise<ComponentType<P>> | null = null;
  let loaded: ComponentType<P> | null = null;
  const fetchChunk = () =>
    (pending ??= load().then(
      (module) => (loaded = pick(module)),
      (error: unknown) => {
        pending = null;
        throw error;
      },
    ));

  function Dialog({ onLoadFailed, ...props }: P & { onLoadFailed: () => void }) {
    // A component type goes through the updater form: React would call it as one otherwise.
    const [Loaded, setLoaded] = useState<ComponentType<P> | null>(() => loaded);
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      fetchChunk().then(
        (component) => {
          if (live) setLoaded(() => component);
        },
        () => {
          if (live) onLoadFailed();
        },
      );
      return () => {
        live = false;
      };
    }, [Loaded, onLoadFailed]);
    return Loaded ? <Loaded {...(props as unknown as P)} /> : null;
  }

  return {
    Dialog,
    preload: () => {
      // The open reports a failure; a preload that failed just leaves the fetch for it.
      fetchChunk().catch(() => {});
    },
  };
}

const history = createLazyDialog(
  () => import("@/components/editor/history-dialog"),
  (module): ComponentType<ComponentProps<typeof HistoryDialog>> => module.HistoryDialog,
);
const games = createLazyDialog(
  () => import("@/components/editor/games-dialog"),
  (module): ComponentType<ComponentProps<typeof GamesDialog>> => module.GamesDialog,
);

export const LazyHistoryDialog = history.Dialog;
export const LazyGamesDialog = games.Dialog;

/**
 * The More menu opened on a saved deck: History may be next, and Games…
 * where the game keeps a journal. Start their chunks.
 */
export function preloadMenuDialogs({ journal }: { journal: boolean }): void {
  history.preload();
  if (journal) games.preload();
}
