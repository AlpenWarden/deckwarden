"use client";

/**
 * Debounced autosave engine for the deck editor (P1.2).
 *
 * markDirty() starts a trailing debounce (~1s); flush() saves immediately.
 * Saves are chained on one promise so two flushes can never race, and edits
 * made while a save is in flight leave the state dirty so a follow-up flush
 * runs. The save callback reads current data from refs at execution time —
 * a save always sends the latest list, never a stale snapshot.
 *
 * Failure keeps the state dirty and reports "error"; retry() re-flushes.
 *
 * Only the newest queued save says how it ended (2026-11-30, the reviewed
 * plan's finding 2). Each flush that queues a save takes the next revision,
 * and a save that settles while a later one is queued says nothing: before,
 * the first of two answering said "Saved" while the second had not started,
 * and a first that failed left "Save failed" on screen after the second had
 * sent everything. The save callback diffs against what the server last
 * acknowledged, so the later save carries whatever the earlier one could
 * not; its answer is the whole truth.
 *
 * A caller that must know the screen is saved before it reads the saved
 * list (a version, a restore) asks whenSettled(). "await flush(), then read
 * isDirty()" is not that question: flush() clears the dirty flag when it
 * QUEUES a save, not when the save answers, so a save queued while the
 * caller waited (a later edit's debounce running out) leaves the flag clear
 * with that save unanswered, and the earlier save's failure says nothing, as
 * above (the independent review of 2026-11-30). whenSettled() waits until
 * the queue stops growing and then reads the flag. The game journal still
 * asks the older way, as it has since Y9a.
 *
 * markDirty, flush, isDirty and whenSettled keep their identity across
 * renders, so they are safe in effect deps. A fresh isDirty per render once
 * re-ran the editor's pagehide/unmount effect on every render, and its
 * cleanup PUT every edit at once through a keepalive fetch (LATER row 161).
 */
import { useCallback, useEffect, useRef, useState } from "react";

export type SaveStatus = "saved" | "dirty" | "saving" | "error";

export interface Autosave {
  status: SaveStatus;
  markDirty: () => void;
  flush: () => Promise<void>;
  /** True while unsaved edits exist (the game journal's flush-first check). Stable. */
  isDirty: () => boolean;
  /**
   * Save now, wait until no save is queued or in flight, and say whether the
   * screen is saved. False: the newest save failed, or an edit landed while
   * this waited (it is saved by its own debounce; the caller asks again).
   * Stable.
   */
  whenSettled: () => Promise<boolean>;
}

/** The trailing debounce: a save starts this long after the last edit. */
const AUTOSAVE_DELAY_MS = 1000;

export function useAutosave(save: () => Promise<void>): Autosave {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  // The newest queued save's revision: an older save settling says nothing.
  const latestFlushRef = useRef(0);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return chainRef.current;
    const revision = ++latestFlushRef.current;
    dirtyRef.current = false;
    setStatus("saving");
    chainRef.current = chainRef.current.then(async () => {
      try {
        await saveRef.current();
        if (revision === latestFlushRef.current && !dirtyRef.current) setStatus("saved");
      } catch {
        // A later save is queued: it sends what this one could not, and answers for both.
        if (revision !== latestFlushRef.current) return;
        dirtyRef.current = true;
        setStatus("error");
      }
    });
    return chainRef.current;
  }, []);

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setStatus("dirty");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  }, [flush]);

  const isDirty = useCallback(() => dirtyRef.current, []);

  const whenSettled = useCallback(async () => {
    let chain = flush();
    for (;;) {
      await chain;
      // The newest save failed, or an edit landed while it was out: not saved, and no retry from here.
      if (dirtyRef.current) return false;
      // A save queued while this waited moved the chain on, and its answer is the one that counts.
      if (chainRef.current === chain) return true;
      chain = chainRef.current;
    }
  }, [flush]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  return { status, markDirty, flush, isDirty, whenSettled };
}
