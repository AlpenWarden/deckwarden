"use client";

/**
 * The editor's persistence (2026-11-30, the reviewed plan's finding 4, its
 * first step): everything between the working deck and the server, moved
 * out of deck-editor.tsx with its logic unchanged.
 *
 *   - the baselines: the body the server last acknowledged for each saved
 *     field (save-fields.ts), which is also the dirty check;
 *   - the draft's row, created by the first flush that has something to say
 *     and never by opening /decks/new (ensureDeck, single-flight);
 *   - the debounced save (useAutosave over `save`), one field after another;
 *   - the keepalive copy a hidden tab, a closing tab or an unmount sends;
 *   - `saveScreenFirst`, what a version and a restore ask for before they
 *     read the saved list, and `flushFirst`, the game journal's older check.
 *
 * The editor stays the ONE owner of the working deck. It hands this hook
 * the refs that mirror its state (`working`) and the hook reads them at the
 * moment of each request, so a save always sends the latest edits. The hook
 * writes two of them, each from the save and from the keepalive copy:
 * FIRST-LIST's stamp, when a full list first goes out (the baseline ref,
 * and `onBaseline` for the state), and the flag that holds a loaded deck's
 * baseline until its list is written.
 *
 * Every callback here keeps its identity across renders (the refs, the
 * state setters and the two callbacks the editor passes are all stable), so
 * the keepalive effect still runs on mount and unmount only: a dependency
 * that changed per render once sent every edit at once (LATER row 161).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type { DeckVisibility } from "@/components/editor/share-dialog";
import { useAutosave, type Autosave } from "@/components/editor/use-autosave";
import type { EditorEntry } from "@/lib/decks/editor-state";
import { firstListStamp, type DeckBaseline } from "@/lib/decks/first-list";
import { goalsPatchBody, type DeckGoals } from "@/lib/decks/goals";
import { ownsPreconPatchBody, type DeckPrecon } from "@/lib/decks/precon-owned";
import {
  cardsSaveBody,
  EMPTY_SAVE_SOURCE,
  nothingToSay,
  SAVE_FIELDS,
  savedBodies,
  type DeckMeta,
  type SavedBodies,
  type SaveFieldKey,
  type SaveSource,
} from "@/lib/decks/save-fields";
import { DECK_TOKEN_HEADER, getDeckToken, setDeckToken } from "@/lib/decks/token-store";
import type { FormatDef, GameId } from "@/lib/games/types";

/**
 * How long a save waits on keepalive copies still in flight (LATER row 163):
 * long enough for a slow write to answer, short enough that a copy whose
 * answer never comes back (sent as the page froze or left) can't hold the
 * autosave for good.
 */
const KEEPALIVE_WAIT_MS = 10_000;

/** Write headers: token when this browser holds one, else the session cookie authenticates. */
export function writeHeaders(deckId: string): Record<string, string> {
  const token = getDeckToken(deckId);
  return { "Content-Type": "application/json", ...(token ? { [DECK_TOKEN_HEADER]: token } : {}) };
}

/** What a fresh server deck would save: a draft's baselines before any edit. */
const FRESH_SAVED: SavedBodies = savedBodies(EMPTY_SAVE_SOURCE);

/**
 * The working deck's refs, owned by the editor: each mirrors a piece of its
 * state so a request serializes the latest edits whenever it fires.
 */
export interface WorkingDeckRefs {
  entriesRef: RefObject<EditorEntry[]>;
  metaRef: RefObject<DeckMeta>;
  goalsRef: RefObject<DeckGoals | null>;
  hiddenRef: RefObject<string[] | null>;
  preconRef: RefObject<DeckPrecon | null>;
  baselineRef: RefObject<DeckBaseline | null>;
  /** FIRST-LIST, the owner's call 4: the baseline is the list a full deck loaded with, unsaved. */
  baselineWaitsRef: RefObject<boolean>;
  /** FIRST-LIST: the format the save's stamp counts a full list by. */
  formatRef: RefObject<FormatDef | null>;
}

/** The row a draft's first save created. */
export interface MintedDeck {
  id: string;
  publicId: string;
  visibility: DeckVisibility;
  /** Owned through the session: the create answered with no claim token. */
  accountDeck: boolean;
}

export interface DeckPersistence {
  firstPending: boolean;
  /** The live deck id: the prop for a saved deck, set once a draft's first save creates the row. */
  deckIdRef: RefObject<string | null>;
  autosave: Autosave;
  /** A draft with nothing to say (LATER row 164): no row, and nothing that would mint one. */
  isBlankDraft: () => boolean;
  /**
   * The working deck's bodies ARE what the server holds, for these fields
   * (all of them when none is named): after a load, and for a seeded
   * draft's name, which rides its create.
   */
  acknowledge: (keys?: readonly SaveFieldKey[]) => void;
  /**
   * Save what is on screen, wait out every save queued meanwhile, and say
   * whether nothing unsaved is left (false: the newest save failed, or an
   * edit landed while this waited). History's check.
   */
  saveScreenFirst: () => Promise<boolean>;
  /** The game journal's check since Y9a, as it was: one flush, then the dirty flag. */
  flushFirst: () => Promise<boolean>;
}

export function useDeckPersistence({
  initialDeckId,
  draftGame,
  draftFormat,
  working,
  onMinted,
  onBaseline,
}: {
  /** null = draft mode: no server deck exists until the first real edit. */
  initialDeckId: string | null;
  /** Draft mode only: what the lazily-created deck will be. */
  draftGame?: GameId;
  draftFormat?: string;
  working: WorkingDeckRefs;
  /** A draft's row exists now: the editor's state follows (the live id, the share facts). Stable. */
  onMinted: (deck: MintedDeck) => void;
  /** FIRST-LIST: a save stamped the baseline; the editor's state follows the ref. Stable. */
  onBaseline: (baseline: DeckBaseline) => void;
}): DeckPersistence {
  const {
    entriesRef,
    metaRef,
    goalsRef,
    hiddenRef,
    preconRef,
    baselineRef,
    baselineWaitsRef,
    formatRef,
  } = working;
  // What the server last acknowledged, one body per saved field (the table
  // in save-fields.ts: the list, the meta, and a PATCH body of its own for
  // the goals, the hidden tokens, the precon answer and the baseline).
  const lastSavedRef = useRef<SavedBodies>({ ...FRESH_SAVED });
  // The working deck as the save reads it: the refs, at the moment of the call.
  const saveSource = useCallback(
    (): SaveSource => ({
      entries: entriesRef.current,
      meta: metaRef.current,
      goals: goalsRef.current,
      hiddenTokens: hiddenRef.current,
      precon: preconRef.current,
      baseline: baselineRef.current,
    }),
    [entriesRef, metaRef, goalsRef, hiddenRef, preconRef, baselineRef],
  );

  // The live deck id: the prop for existing decks, set by ensureDeck once a
  // draft's first save creates the row. A ref because save/keepalive closures
  // must see the fresh id without re-subscribing.
  const deckIdRef = useRef<string | null>(initialDeckId);
  const createChainRef = useRef<Promise<string> | null>(null);
  // Keepalive copies still in flight (LATER row 163), settled or not: the
  // next save waits for their answers before it diffs.
  const keepaliveRef = useRef<Promise<void> | null>(null);
  // Whether the editor is still on screen (LATER row 573): a create can
  // answer after a client-side navigation took the editor away. Set in the
  // effect as well as cleared, so Strict Mode's second mount reads true.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /**
   * Draft mode's whole point (P2.8 follow-up): the deck row is created by the
   * FIRST flush that has something to say — a card added or a name typed —
   * never by merely opening /decks/new. Click around and leave, and nothing
   * lands on your account. Single-flight so a debounce/flush race can't mint
   * two decks; a failed create clears the chain so autosave's retry re-runs
   * it instead of wedging.
   */
  const ensureDeck = useCallback(async (): Promise<string> => {
    if (deckIdRef.current) return deckIdRef.current;
    createChainRef.current ??= (async () => {
      // A seeded draft's name rides the create itself (W8b): the precon
      // seeder wrote metaRef.name AND the meta baseline, so without this
      // the row would mint as "Untitled deck" and nothing would ever PATCH
      // the name in. A typed name goes along too — its PATCH then no-ops
      // into the debounced meta diff as before.
      const name = metaRef.current.name.trim();
      // Goals ride the create too (Y4b): a target or an answer is a real
      // edit, and the draft mints with it — see the baseline below.
      const goals = goalsRef.current;
      // The precon a seeded draft came from (PRECON-OWNED) rides it whatever
      // edit mints the row, and so does its answer when it came first.
      const precon = preconRef.current;
      const res = await fetch("/api/decks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `website` is the create route's honeypot — always sent empty.
        body: JSON.stringify({
          game: draftGame,
          format: draftFormat,
          ...(name ? { name } : {}),
          ...(goals ? { goals } : {}),
          ...(precon
            ? {
                fromPrecon: precon.slug,
                ...(precon.owns !== null ? { ownsPrecon: precon.owns } : {}),
              }
            : {}),
          website: "",
        }),
      });
      if (!res.ok) throw new Error(`Deck creation failed (${res.status})`);
      const json: {
        deck: { id: string; publicId: string; visibility: DeckVisibility };
        claimToken: string | null;
      } = await res.json();
      // Adopt the deck before the token check: if storage is broken the row
      // exists either way, and retrying must not mint duplicates.
      deckIdRef.current = json.deck.id;
      // The row holds the goals the create carried: no PATCH for them (a
      // change made while the create was in flight still differs, and saves).
      lastSavedRef.current.goals = goalsPatchBody(goals);
      // The same for the precon's answer (PRECON-OWNED).
      lastSavedRef.current.precon = ownsPreconPatchBody(precon?.owns ?? null);
      onMinted({
        id: json.deck.id,
        publicId: json.deck.publicId,
        visibility: json.deck.visibility,
        accountDeck: json.claimToken === null,
      });
      // Same editor, real URL from here on — reloads and back/forward land on
      // /decks/[id]/edit; no remount, no lost pane state. Only while the
      // editor is still the page (LATER row 573): a player who followed a
      // link while the create was out is on another page by now, and the
      // rewrite would put the editor's address over it. The row exists
      // either way, and the save that asked for it goes on below.
      if (mountedRef.current) {
        window.history.replaceState(null, "", `/decks/${json.deck.id}/edit`);
      }
      if (json.claimToken && !setDeckToken(json.deck.id, json.claimToken)) {
        throw new Error(
          "Couldn't store this deck's edit key. Enable browser storage and try again.",
        );
      }
      return json.deck.id;
    })().catch((err: unknown) => {
      if (!deckIdRef.current) createChainRef.current = null;
      throw err;
    });
    return createChainRef.current;
  }, [draftGame, draftFormat, onMinted, goalsRef, metaRef, preconRef]);

  /**
   * A draft with nothing to say (LATER row 164): no row yet, and the list and
   * the meta still serialize to their baselines — what a fresh server deck
   * would save. An edit undone back to nothing leaves a draft here: a seeded
   * commander removed, a typed name erased.
   */
  const isBlankDraft = useCallback(
    // The fields that mint a row (save-fields.ts): the list, the meta, a
    // target or an answer (Y4b, D5) and the precon's answer (PRECON-OWNED).
    () => deckIdRef.current === null && nothingToSay(saveSource(), lastSavedRef.current),
    [saveSource],
  );

  // Wait for the keepalive copies still in flight. Bounded, and waited out
  // once: a copy whose answer never comes can't wedge the autosave, or hold
  // a version action for longer than KEEPALIVE_WAIT_MS.
  const keepaliveAnswered = useCallback(async () => {
    const pending = keepaliveRef.current;
    if (!pending) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      pending,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, KEEPALIVE_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    if (keepaliveRef.current === pending) keepaliveRef.current = null;
  }, []);

  const save = useCallback(async () => {
    // A blank draft mints nothing: the row is for the first flush that has
    // something to say. useAutosave settles back to "saved", so the slot
    // reads "Draft" again and the draft-only doors stay.
    if (isBlankDraft()) return;
    const deckId = await ensureDeck();
    // A keepalive copy still in flight (a hidden tab, LATER row 163) answers
    // first: a newer list never races an older copy to the server, and a
    // copy that failed leaves its diff for this save.
    await keepaliveAnswered();
    // FIRST-LIST: the save that first sends a full list sets the baseline to
    // it; its PATCH follows the list's PUT below.
    const stamped = firstListStamp(
      baselineRef.current,
      preconRef.current,
      formatRef.current,
      entriesRef.current,
    );
    if (stamped) {
      baselineRef.current = stamped;
      onBaseline(stamped);
    }
    // Every saved field in the table's order (save-fields.ts): the list
    // first, then the deck row's settings, each a body of its own, so the
    // goals' PATCH leaves updated_at and the deck's place in every "recent"
    // order alone (Y4b). A field goes when its body differs from the one the
    // server last acknowledged, and is acknowledged on its own answer: a
    // save refused half-way leaves the rest for the retry. The body is read
    // when its turn comes, so a name typed during the list's PUT rides this
    // save's PATCH. A draft's goals and precon answer rode its create
    // (ensureDeck moved those baselines).
    const headers = writeHeaders(deckId);
    for (const field of SAVE_FIELDS) {
      // FIRST-LIST, the owner's call 4: the baseline a full deck loaded with
      // waits for the list's own write (a target or a rename alone is no
      // change to the deck); the list is first, so it follows in this save.
      if (field.key === "baseline" && baselineWaitsRef.current) continue;
      const body = field.body(saveSource());
      if (body === lastSavedRef.current[field.key]) continue;
      const res = await fetch(field.url(deckId), { method: field.method, headers, body });
      if (!res.ok) throw new Error(field.refused(res.status));
      lastSavedRef.current[field.key] = body;
      if (field.key === "cards") baselineWaitsRef.current = false;
    }
  }, [
    isBlankDraft,
    ensureDeck,
    keepaliveAnswered,
    saveSource,
    onBaseline,
    baselineRef,
    baselineWaitsRef,
    entriesRef,
    formatRef,
    preconRef,
  ]);

  const autosave = useAutosave(save);
  const { flush, isDirty, whenSettled, markDirty: markUnsaved } = autosave;

  // Flush pending edits when the tab goes hidden or closes (pagehide), or
  // the component unmounts on client-side navigation. keepalive lets the
  // request outlive the page; the await-less send is the best a closing tab
  // allows. Hidden is the Page Lifecycle's last reliable event on a phone:
  // an OS that discards a backgrounded tab, or a crash, sends no pagehide
  // (LATER row 163). Before creation the leave guard below protects the
  // first real edit. A hard exit cannot guarantee delivery.

  // The gate is the body diff alone, and a baseline moves only when its copy
  // is answered OK (row 163): a list the debounced save has in flight goes
  // again (flush cleared the dirty flag first, and a full replace is
  // idempotent), and a copy that failed — the page back from the
  // back/forward cache, or a hidden tab gone offline — leaves its diff for
  // the next save instead of a silent "Saved". save() waits on the copies.
  //
  // The deps must never change: the cleanup's flush then runs on unmount
  // only. A dep that changed per render sent every edit at once through an
  // unchecked keepalive PUT, bypassing the debounce (LATER row 161).
  useEffect(() => {
    const flushKeepalive = () => {
      const deckId = deckIdRef.current;
      if (!deckId) return;
      const headers = writeHeaders(deckId);
      const copies: Promise<void>[] = [];
      // FIRST-LIST: a list going out full for the first time sets the
      // baseline here too (save()'s rule), so a tab closed on its 100th card
      // keeps it. Only with that list: a hidden tab with nothing to send writes nothing.
      if (cardsSaveBody(entriesRef.current) !== lastSavedRef.current.cards) {
        // The list goes: a baseline a full deck loaded with goes with it (call 4).
        baselineWaitsRef.current = false;
        const stamped = firstListStamp(
          baselineRef.current,
          preconRef.current,
          formatRef.current,
          entriesRef.current,
        );
        if (stamped) {
          baselineRef.current = stamped;
          onBaseline(stamped);
        }
      }
      // The same table the save walks (save-fields.ts), so a field can't be
      // saved while editing and forgotten here. The delivery is this path's
      // own: every differing field at once, keepalive, nothing awaited, a
      // baseline moved only on an OK answer.
      const source = saveSource();
      for (const field of SAVE_FIELDS) {
        // A deck loaded full holds its baseline unsaved until the list's own
        // copy goes (the owner's call 4); any other baseline goes as it is.
        if (field.key === "baseline" && baselineWaitsRef.current) continue;
        const body = field.body(source);
        if (body === lastSavedRef.current[field.key]) continue;
        copies.push(
          (async () => {
            try {
              const res = await fetch(field.url(deckId), {
                method: field.method,
                headers,
                body,
                keepalive: true,
              });
              if (res.ok) lastSavedRef.current[field.key] = body;
            } catch {
              // Lost to the network: the diff stays for the next save.
            }
          })(),
        );
      }
      if (copies.length === 0) return;
      const settled: Promise<void> = Promise.all([keepaliveRef.current, ...copies]).then(() => {
        if (keepaliveRef.current === settled) keepaliveRef.current = null;
      });
      keepaliveRef.current = settled;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushKeepalive();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flushKeepalive);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flushKeepalive);
      flushKeepalive();
    };
    // Every dep is a ref, a state setter or a callback over refs: none changes, so this is
    // still mount and unmount only.
  }, [saveSource, onBaseline, baselineRef, baselineWaitsRef, entriesRef, formatRef, preconRef]);

  // What a version and a restore need first (2026-11-30, the reviewed plan's
  // finding 1): the screen saved. Save version freezes the saved list, and
  // Restore keeps it as the safety version. The engine's whenSettled() saves
  // inside the debounce window, waits for every save queued before AND while
  // it waits, and answers false when the newest one failed: the dialog then
  // sends nothing and says so. An edit that lands while it waits also reads
  // as false; the next press goes through.
  //
  // 2026-12-01 (LATER row 568, call 3): it also waits for a hidden tab's
  // keepalive copy that is still unanswered, as a save does. With nothing
  // unsaved no save ran to wait for it, so a copy that stalled could land
  // AFTER a restore and put the older list back until the next save, or a
  // version could be cut from a list the copy had not reached yet.
  // The two waits take turns until neither has anything left: a tab that
  // goes away while this waits on the save sends its copy THEN, and the
  // save answering must not let the action out over it (the independent
  // review of 4a57159). Each further turn needs the tab to hide again.
  const saveScreenFirst = useCallback(async () => {
    for (;;) {
      await keepaliveAnswered();
      if (!(await whenSettled())) return false;
      if (keepaliveRef.current === null) return true;
    }
  }, [keepaliveAnswered, whenSettled]);

  // A POST acknowledges ownership, not the list. Keep the warning through
  // the subsequent fields and any queued edits, until autosave settles.
  const [established, setEstablished] = useState(initialDeckId !== null);
  const [meaningful, setMeaningful] = useState(false);
  const markDirty = useCallback(() => {
    if (initialDeckId === null) setMeaningful(createChainRef.current !== null || !isBlankDraft());
    markUnsaved();
  }, [initialDeckId, isBlankDraft, markUnsaved]);
  const firstPending = !established && meaningful && autosave.status !== "saved";
  if (!established && meaningful && autosave.status === "saved") setEstablished(true);
  const leaving = useRef(false);
  useEffect(() => {
    if (!firstPending) return;
    let replay = false;
    const warn = (event: BeforeUnloadEvent) => {
      if (replay) return;
      event.preventDefault();
      event.returnValue = true;
    };
    const follow = async (event: Event, proceed: () => void) => {
      if (replay || event.defaultPrevented) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (leaving.current) return;
      leaving.current = true;
      try {
        if ((await saveScreenFirst()) && mountedRef.current) {
          replay = true;
          proceed();
        }
      } finally {
        replay = false;
        leaving.current = false;
      }
    };
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.hasAttribute("download") ||
        (link.target && link.target !== "_self") ||
        link.getAttribute("href")?.startsWith("#")
      )
        return;
      const href = link.href;
      if (!/^https?:/.test(href)) return;
      void follow(event, () => {
        if (link.isConnected && link.href === href) link.click();
      });
    };
    const submit = (event: SubmitEvent) => {
      const form = event.target;
      if (form instanceof HTMLFormElement && form.matches('[data-slot="header-search"]'))
        void follow(event, () => form.requestSubmit());
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", click, true);
    document.addEventListener("submit", submit, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", click, true);
      document.removeEventListener("submit", submit, true);
    };
  }, [firstPending, saveScreenFirst]);

  // The game journal's own check since Y9a, as it was at `5af814c`: one
  // flush, then the dirty flag. It does not wait for a save queued while it
  // waits, the hole whenSettled() closes for History; pointing the journal
  // at saveScreenFirst is one line and the owner's call (LATER.md).
  const flushFirst = useCallback(async () => {
    await flush();
    return !isDirty();
  }, [flush, isDirty]);

  const acknowledge = useCallback(
    (keys?: readonly SaveFieldKey[]) => {
      const bodies = savedBodies(saveSource());
      if (!keys) lastSavedRef.current = bodies;
      else for (const key of keys) lastSavedRef.current[key] = bodies[key];
    },
    [saveSource],
  );

  return {
    firstPending,
    deckIdRef,
    autosave: { ...autosave, markDirty },
    isBlankDraft,
    acknowledge,
    saveScreenFirst,
    flushFirst,
  };
}
