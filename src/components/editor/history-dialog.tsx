"use client";

/**
 * History dialog (P3.6): the deck-level versioning surface, opened from the
 * editor header (versioning is a deck concern, not a fourth right-pane tab).
 *
 *   - Save version: freeze the live list under a note. Shows n / cap and
 *     says so when the cap is hit — nothing is evicted behind the user.
 *     The cap counts saved versions only (Y9a): a logged game's played
 *     snapshot is listed too, but never takes a slot, and stays while its
 *     games do (no Delete; the route refuses a version a game uses).
 *   - Versions list: note, date, card count; Compare (diff to the live
 *     list, via the pure diff), Restore (confirmed; the editor saves
 *     pending edits first and re-hydrates after), Delete (confirmed).
 *   - Both version actions wait for the save (2026-11-30, the reviewed
 *     plan's finding 1). A version is cut from the SAVED list (Save version
 *     freezes it; Restore keeps it as the safety version), so each first
 *     asks the editor to save what is on screen (`onBeforeVersion`) and
 *     sends nothing when that save failed: the dialog stays open and says
 *     so, and pressing the action again is the retry. Before, Save version
 *     posted at once (inside the debounce window the version missed the
 *     newest edit) and Restore went out after a save that had failed.
 *   - Around a Restore (2026-12-01, LATER row 568, the owner's three calls):
 *     (1) once the restore is in, the EDITOR re-reads the deck first and the
 *     dialog's own list after, and the dialog cannot be closed from the
 *     restore being sent until the editor holds the restored list
 *     (RESTORE_HOLD_MS at most, so a request that stalls cannot trap it).
 *     The hold is the dialog's alone: it closes the way an edit was made
 *     in that moment, Escape, and not an edit that reaches the editor
 *     from elsewhere (LATER.md).
 *     Before, the dialog reloaded its list first and could be closed
 *     meanwhile: the screen behind it was the list from before the restore,
 *     marked saved, and an edit made there was replaced when the restored
 *     list arrived. (2) Save version and Restore still waiting for the save
 *     when the dialog closes are dropped: closing takes the pressed action
 *     with it, as it does a logged game (games-dialog.tsx). Before, the
 *     action ran once the save landed, after the player had taken the dialog
 *     away. (3) is the editor's half: `onBeforeVersion` also waits for a
 *     hidden tab's keepalive copy that is still unanswered
 *     (use-deck-persistence.ts).
 *   - Upstream (forks only): the credit line plus "their changes since you
 *     forked" (baseline v1 -> upstream's current list) and "your changes
 *     since forking" (baseline v1 -> live list).
 *   - Y10 (WAVE4 D10): each version a game was played with says so —
 *     "Played 3 · 2–1" — which is how History groups the games under their
 *     lists (the games themselves live in the Games dialog). Save version
 *     says "No card changes since vN" when the screen's list hashes like
 *     the newest version's (`playableListHash` is isomorphic; the GET sends
 *     the newest hash). Saving stays open: a note, a tag or a printing is
 *     still worth a version, and the hash doesn't see them.
 *
 * All requests carry the editor's ownership proof (claim token header when
 * this browser holds one, else the session cookie).
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { DeckDiffView } from "@/components/deck/deck-diff-view";
import { ForkCreditLine } from "@/components/deck/fork-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { diffDeckLists, type DeckDiff, type FrozenCard } from "@/lib/decks/diff";
import type { EditorCard, EditorEntry } from "@/lib/decks/editor-state";
import type { ForkCredit } from "@/lib/decks/fork-credit";
import { playableListHash } from "@/lib/decks/list-hash";
import { DECK_TOKEN_HEADER, getDeckToken } from "@/lib/decks/token-store";
import type { FormatDef } from "@/lib/games/types";
import { JOURNAL_COPY } from "@/lib/journal/copy";
import type { Tally } from "@/lib/journal/record";

interface VersionSummary {
  version: number;
  note: string | null;
  /** saved = counts toward the cap · played = a logged game's list (Y9a). */
  kind: "saved" | "played";
  createdAt: string;
  cardCount: number;
  /** Y10: the games played with this list; null when none. */
  record: Tally | null;
}

interface VersionsResponse {
  versions: VersionSummary[];
  currentVersion: number;
  cap: number;
  /** Y10: the newest version's playable-list hash (null with no versions). */
  latestListHash: string | null;
}

interface VersionDetail extends VersionSummary {
  cards: FrozenCard[];
  names: Record<string, string>;
}

interface UpstreamResponse {
  credit: ForkCredit | null;
  baseline: FrozenCard[] | null;
  baselineNote: string | null;
  upstream: FrozenCard[] | null;
  names: Record<string, string>;
}

export interface RestoreOutcome {
  restoredVersion: number;
  safetyVersion: number;
  count: number;
  printingsReset: number;
  cardsDropped: number;
}

/** The save a version needs failed: nothing was sent, and the action can be pressed again. */
const NOT_SAVED = {
  save: "Your latest changes didn't save, so no version was saved. Try again.",
  restore: "Your latest changes didn't save, so nothing was restored. Try again.",
} as const;

function authHeaders(deckId: string): Record<string, string> {
  const token = getDeckToken(deckId);
  return { "Content-Type": "application/json", ...(token ? { [DECK_TOKEN_HEADER]: token } : {}) };
}

function toFrozen(entries: readonly EditorEntry[]): FrozenCard[] {
  return entries.map((e) => ({
    cardId: e.cardId,
    zone: e.zone,
    qty: e.qty,
    tags: e.tags,
    printingId: e.printingId ?? null,
  }));
}

function versionLabel(v: VersionSummary): string {
  return v.note?.trim() ? v.note : `Version ${v.version}`;
}

function dateLabel(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * How long a restore holds the dialog shut at most (LATER row 568, call 1):
 * from the restore being sent until the editor holds the restored list. A
 * restore or a re-read that never answers lets go after this.
 */
export const RESTORE_HOLD_MS = 10_000;

export function HistoryDialog({
  deckId,
  format,
  entries,
  cards,
  forkedFrom,
  onBeforeVersion,
  onRestored,
  onClose,
}: {
  deckId: string;
  format: FormatDef;
  /** The live list (in-memory truth) — the "now" side of every comparison. */
  entries: readonly EditorEntry[];
  cards: ReadonlyMap<string, EditorCard>;
  forkedFrom: ForkCredit | null;
  /**
   * Save what's on screen before a version is cut from the saved list (Save
   * version's snapshot, Restore's safety version): true once nothing unsaved
   * is left, false when the save failed.
   */
  onBeforeVersion: () => Promise<boolean>;
  /** Re-hydrate the editor from the server after a restore. */
  onRestored: (outcome: RestoreOutcome) => Promise<void>;
  onClose: () => void;
}) {
  const [list, setList] = useState<VersionsResponse | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [compare, setCompare] = useState<{
    version: number;
    label: string;
    diff: DeckDiff;
    names: Record<string, string>;
  } | null>(null);
  const [upstream, setUpstream] = useState<UpstreamResponse | null>(null);
  /**
   * False once the dialog has closed or left the page: an action still
   * waiting for the save is dropped then (docblock, call 2).
   */
  const stillOpen = useRef(true);
  /** True while a restore holds the dialog shut (docblock, call 1). */
  const held = useRef(false);
  useEffect(() => {
    stillOpen.current = true;
    return () => {
      stillOpen.current = false;
    };
  }, []);
  /** Close, unless a restore holds the dialog; and take a waiting action along. */
  const close = () => {
    if (held.current) return;
    stillOpen.current = false;
    onClose();
  };

  const liveNames = useCallback(
    (extra: Record<string, string>): Record<string, string> => {
      const merged: Record<string, string> = { ...extra };
      for (const [id, card] of cards) merged[id] = card.name;
      return merged;
    },
    [cards],
  );

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/decks/${deckId}/versions`, {
      headers: authHeaders(deckId),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Couldn't load versions (${res.status}).`);
    setList((await res.json()) as VersionsResponse);
  }, [deckId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await refresh();
      } catch (err) {
        if (!cancelled) setListError(err instanceof Error ? err.message : String(err));
      }
    })();
    if (forkedFrom) {
      void (async () => {
        try {
          const res = await fetch(`/api/decks/${deckId}/upstream`, {
            headers: authHeaders(deckId),
            cache: "no-store",
          });
          if (!res.ok) throw new Error(`Couldn't load the upstream deck (${res.status}).`);
          const json = (await res.json()) as UpstreamResponse;
          if (!cancelled) setUpstream(json);
        } catch (err) {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err));
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [deckId, forkedFrom, refresh]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveVersion = () =>
    run(async () => {
      const screenSaved = await onBeforeVersion();
      // Closed while it waited for the save: dropped (docblock, call 2).
      if (!stillOpen.current) return;
      if (!screenSaved) throw new Error(NOT_SAVED.save);
      const res = await fetch(`/api/decks/${deckId}/versions`, {
        method: "POST",
        headers: authHeaders(deckId),
        body: JSON.stringify({ note: note.trim() }),
      });
      if (res.status === 409) {
        const json = (await res.json()) as { error: string };
        throw new Error(json.error);
      }
      if (!res.ok) throw new Error(`Couldn't save the version (${res.status}).`);
      const saved = (await res.json()) as { version: number; cardCount: number };
      setNote("");
      setStatus(`Saved version ${saved.version} (${saved.cardCount} cards).`);
      await refresh();
    });

  const compareVersion = (v: VersionSummary) =>
    run(async () => {
      const res = await fetch(`/api/decks/${deckId}/versions/${v.version}`, {
        headers: authHeaders(deckId),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Couldn't load version ${v.version} (${res.status}).`);
      const detail = (await res.json()) as VersionDetail;
      setCompare({
        version: v.version,
        label: versionLabel(v),
        diff: diffDeckLists(detail.cards, toFrozen(entries)),
        names: liveNames(detail.names),
      });
    });

  const restoreVersion = (v: VersionSummary) =>
    run(async () => {
      if (
        !window.confirm(
          `Restore “${versionLabel(v)}”? The current list is saved as a new version first, so this can be undone.`,
        )
      ) {
        return;
      }
      const screenSaved = await onBeforeVersion();
      // Closed while it waited for the save: dropped (docblock, call 2).
      if (!stillOpen.current) return;
      if (!screenSaved) throw new Error(NOT_SAVED.restore);
      // From here the server's list changes: hold the dialog until the
      // editor behind it holds that list too (docblock, call 1).
      held.current = true;
      const release = setTimeout(() => {
        held.current = false;
      }, RESTORE_HOLD_MS);
      let reload: { failed: unknown } | null = null;
      try {
        const res = await fetch(`/api/decks/${deckId}/versions/${v.version}/restore`, {
          method: "POST",
          headers: authHeaders(deckId),
        });
        if (res.status === 409 || res.status === 422) {
          const json = (await res.json()) as { error: string };
          throw new Error(json.error);
        }
        if (!res.ok) throw new Error(`Couldn't restore (${res.status}).`);
        const outcome = (await res.json()) as RestoreOutcome;
        const notes: string[] = [
          `Restored version ${outcome.restoredVersion}; the previous list is version ${outcome.safetyVersion}.`,
        ];
        if (outcome.printingsReset > 0) {
          notes.push(
            outcome.printingsReset === 1
              ? "1 chosen printing no longer exists and fell back to the default printing."
              : `${outcome.printingsReset} chosen printings no longer exist and fell back to the default printing.`,
          );
        }
        if (outcome.cardsDropped > 0) {
          notes.push(
            outcome.cardsDropped === 1
              ? "1 card no longer exists in the card database and could not be restored."
              : `${outcome.cardsDropped} cards no longer exist in the card database and could not be restored.`,
          );
        }
        setStatus(notes.join(" "));
        setCompare(null);
        // The editor first: the screen behind the dialog is the restored list
        // before anything else is asked for.
        try {
          await onRestored(outcome);
        } catch (err) {
          reload = { failed: err };
        }
      } finally {
        clearTimeout(release);
        held.current = false;
      }
      // Then the dialog's own list (the safety version is new in it), also
      // when the editor's re-read failed. That failure is the one to say,
      // whatever the list's reload does: the screen behind the dialog is
      // not the restored list.
      try {
        await refresh();
      } catch (err) {
        if (!reload) throw err;
      }
      if (reload) throw reload.failed;
    });

  const deleteVersion = (v: VersionSummary) =>
    run(async () => {
      if (!window.confirm(`Delete “${versionLabel(v)}”? This can't be undone.`)) return;
      const res = await fetch(`/api/decks/${deckId}/versions/${v.version}`, {
        method: "DELETE",
        headers: authHeaders(deckId),
      });
      if (res.status === 409) {
        const json = (await res.json()) as { error: string };
        throw new Error(json.error);
      }
      if (!res.ok && res.status !== 204) throw new Error(`Couldn't delete (${res.status}).`);
      if (compare?.version === v.version) setCompare(null);
      setStatus(`Deleted version ${v.version}.`);
      await refresh();
    });

  // The cap counts saved versions only (Y9a): played snapshots never block a save or a restore.
  const savedCount = list?.versions.filter((v) => v.kind !== "played").length ?? 0;
  const atCap = list !== null && savedCount >= list.cap;
  const live = toFrozen(entries);
  // The screen's list against the newest version's: the same cards, said before a save.
  const newest = list?.versions[0];
  const unchangedSince =
    newest &&
    list.latestListHash !== null &&
    // MAYBE-LIST: with the format, the hash leaves Maybe out (a Maybe edit is no card change).
    list.latestListHash === playableListHash(entries, format)
      ? newest.version
      : null;

  return (
    <Modal label="Deck history" onClose={close} wide>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void saveVersion();
        }}
      >
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          disabled={busy || atCap}
          aria-label="Version note"
          placeholder="Note for this version (e.g. “post-FNM cuts”)"
          className="min-w-0 flex-1"
        />
        <Button type="submit" size="sm" disabled={busy || atCap || list === null}>
          Save version
        </Button>
        {list && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {savedCount} / {list.cap}
          </span>
        )}
      </form>
      {unchangedSince !== null && (
        <p className="text-muted-foreground text-xs" data-slot="history-unchanged">
          {JOURNAL_COPY.noCardChangesSince(unchangedSince)}
        </p>
      )}
      {atCap && (
        <p className="text-destructive text-xs">
          This deck has reached the {list?.cap}-version limit. Delete an old version to save or
          restore.
        </p>
      )}
      {status && (
        <p aria-live="polite" className="text-xs">
          {status}
        </p>
      )}
      {error && (
        <p aria-live="polite" className="text-destructive text-xs">
          {error}
        </p>
      )}

      <section>
        <h3 className="text-muted-foreground border-b pb-1 text-xs font-medium tracking-wide uppercase">
          Versions
        </h3>
        {listError ? (
          <p className="text-destructive mt-2 text-xs">{listError}</p>
        ) : list === null ? (
          <p className="text-muted-foreground mt-2 text-xs">Loading…</p>
        ) : list.versions.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-xs">
            No versions yet. Save one to mark a milestone you can compare against or restore later.
          </p>
        ) : (
          <ul className="mt-1 divide-y">
            {list.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="text-sm font-medium break-words">{versionLabel(v)}</span>
                  <span className="text-muted-foreground block text-xs">
                    v{v.version} ({dateLabel(v.createdAt)}) ·{" "}
                    <span className="tabular-nums">{v.cardCount}</span> cards
                    {v.record && (
                      <>
                        {", "}
                        <span data-slot="history-played" aria-hidden className="tabular-nums">
                          {JOURNAL_COPY.playedRow(v.record)}
                        </span>
                        <span className="sr-only">{JOURNAL_COPY.playedRowWords(v.record)}</span>
                      </>
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 gap-1">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    aria-pressed={compare?.version === v.version}
                    onClick={() => void compareVersion(v)}
                  >
                    Compare
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy || atCap}
                    onClick={() => void restoreVersion(v)}
                  >
                    Restore
                  </Button>
                  {/* A played snapshot goes with its last game (Y9a), never from here. */}
                  {v.kind !== "played" && (
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={busy}
                      aria-label={`Delete version ${v.version}`}
                      onClick={() => void deleteVersion(v)}
                    >
                      Delete
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {compare && (
        <section>
          <div className="flex items-baseline justify-between border-b pb-1">
            <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {compare.label} → now
            </h3>
            <Button variant="ghost" size="xs" onClick={() => setCompare(null)}>
              Close
            </Button>
          </div>
          <div className="mt-2">
            <DeckDiffView
              diff={compare.diff}
              names={compare.names}
              format={format}
              emptyLabel="No card changes since this version (tags and printings aren't compared)."
            />
          </div>
        </section>
      )}

      {forkedFrom && (
        <section>
          <h3 className="text-muted-foreground border-b pb-1 text-xs font-medium tracking-wide uppercase">
            Upstream
          </h3>
          <p className="mt-2">
            <ForkCreditLine credit={forkedFrom} className="text-sm" />
          </p>
          {upstream === null ? (
            <p className="text-muted-foreground mt-2 text-xs">Loading…</p>
          ) : upstream.baseline === null ? (
            <p className="text-muted-foreground mt-2 text-xs">
              The fork baseline (version 1, the upstream list at fork time) was deleted, so changes
              since forking can’t be shown.
            </p>
          ) : (
            <div className="mt-2 space-y-3">
              <div>
                <h4 className="text-xs font-medium">Their changes since you forked</h4>
                <div className="mt-1">
                  {upstream.upstream === null ? (
                    <p className="text-muted-foreground text-xs">
                      The upstream deck is private now, so its current list can’t be shown.
                    </p>
                  ) : (
                    <DeckDiffView
                      diff={diffDeckLists(upstream.baseline, upstream.upstream)}
                      names={upstream.names}
                      format={format}
                      emptyLabel="The upstream list hasn't changed since you forked."
                    />
                  )}
                </div>
              </div>
              <div>
                <h4 className="text-xs font-medium">Your changes since forking</h4>
                <div className="mt-1">
                  <DeckDiffView
                    diff={diffDeckLists(upstream.baseline, live)}
                    names={liveNames(upstream.names)}
                    format={format}
                    emptyLabel="You haven't changed the list since forking."
                  />
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </Modal>
  );
}
