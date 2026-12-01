"use client";

/**
 * The editor's dialogs and where focus goes when one closes (2026-11-30,
 * the reviewed plan's finding 4, its third step). Moved out of
 * deck-editor.tsx with its logic unchanged: which dialog is open (one slot,
 * so opening a sheet from another closes the first), what the sheet was
 * opened with (a swap's card, the Why sheet's place, the autofill sheet's
 * pinned combo and its ticked box), who opened it, and the focus rule.
 *
 * The focus rule has three cases. A dialog opened from the More menu goes
 * back to the More trigger (`dialogFromMenu` + `moreRef`: the menu item is
 * gone by then). A door that names its own return target sets
 * `closeFocusRef` (a function, resolved AFTER the closing commit, since the
 * element it names may only exist then), and Base UI's own return focus
 * stands down for it (`sheetFinalFocus`). Everything else keeps Base UI's
 * default: back to the opener.
 *
 * Nothing here touches the deck: opening, closing or moving between dialogs
 * never marks dirty and never creates a row. The edits a dialog applies are
 * the editor's.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type { EditorDialog } from "@/components/editor/editor-header";
import type { SearchPaneHandle } from "@/components/editor/search-pane";
import type { ComboPin } from "@/lib/combos/view";
import type { EditorCard } from "@/lib/decks/editor-state";

export function useEditorDialogs({
  searchRef,
}: {
  /** The search box's handle: "Swap in…" from search hands focus back to the box. */
  searchRef: RefObject<SearchPaneHandle | null>;
}) {
  const [dialog, setDialog] = useState<EditorDialog | null>(null);
  // Where the Why sheet opens (Y6a): at Your target when the goals line's
  // "Change" opened it, at its top from "Why?".
  const [sheetAt, setSheetAt] = useState<"target" | null>(null);
  // DECK-PREVIEW-BRACKET: who opened the sheet — the Share dialog's bracket
  // line, whose dialog the sheet's close brings back — and where that
  // dialog's focus lands on open (back from the sheet: the line's action).
  const [sheetFrom, setSheetFrom] = useState<"share" | null>(null);
  const [shareAt, setShareAt] = useState<"bracket" | null>(null);
  // The swap sheets (Y7b): whose alternatives "swap" shows and who asked (a
  // deck row or the conflict callout); what "swap-in" brings in, and from
  // where (search or a panel). `closeFocusRef` says where focus goes once
  // the sheet has closed — resolved after that commit (see the effect), as
  // the element it names may only exist then.
  const [swapTarget, setSwapTarget] = useState<{
    card: EditorCard;
    from: "row" | "callout";
  } | null>(null);
  const [swapInTarget, setSwapInTarget] = useState<{
    card: EditorCard;
    qty: number;
    from: "search" | "panel";
  } | null>(null);
  const closeFocusRef = useRef<(() => HTMLElement | null) | null>(null);
  // Who opened the dialog decides where focus lands when it closes: a
  // menu-opened one goes back to the More trigger (its menu item is gone by
  // then); the `?` sheet returns to wherever `?` was pressed (R3).
  const [dialogFromMenu, setDialogFromMenu] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  // The combo the review sheet is built around (X3): set by the combo
  // seeder (for its ?autofill=1 sheet) and by the Combo Radar's "Suggest
  // full list", cleared whenever the sheet closes (Cancel, Esc, Apply);
  // the empty-deck door and More → Autofill… open the plain sheet.
  const [autofillPin, setAutofillPin] = useState<ComboPin | null>(null);
  // COLLECTION-PAGE: whether the sheet now open starts with "Only cards I
  // own" ticked. Set by the `?autofill=1` latch from `draftOwned`, and
  // cleared with the pin whenever the sheet closes or another door opens it.
  const [autofillStartOwned, setAutofillStartOwned] = useState(false);
  const openShortcuts = useCallback(() => {
    setDialogFromMenu(false);
    setDialog("shortcuts");
  }, []);
  const openFromHeader = useCallback((next: EditorDialog) => {
    // More → Autofill… is the plain sheet, never a combo's (X3) and never
    // the collection link's ticked one (COLLECTION-PAGE).
    if (next === "autofill") {
      setAutofillPin(null);
      setAutofillStartOwned(false);
    }
    // The header's Share opens the dialog at its top (DECK-PREVIEW-BRACKET).
    if (next === "share") setShareAt(null);
    setDialogFromMenu(next !== "share");
    setDialog(next);
  }, []);
  // The swap sheets' doors (Y7b). Both are the dialog slot, so opening one
  // from the Why sheet's callout closes that sheet; neither touches the deck.
  // A callout's sheet hands focus to "Why?" — or, while the new list's facts
  // are checked and "Why?" is away, to the bracket line, one Tab before it.
  const focusBracketLine = useCallback(() => {
    const line = document.querySelector<HTMLElement>("[data-slot=bracket-line]");
    return line?.querySelector<HTMLElement>("button[aria-haspopup=dialog]") ?? line;
  }, []);
  const openSwap = useCallback(
    (card: EditorCard, from: "row" | "callout") => {
      // The callout's own button is gone with its sheet: "Why?" either way.
      // A row's goes back to its "Swap…" — named, since a click doesn't focus
      // a button everywhere (Safari), so "what was focused" can't be trusted.
      closeFocusRef.current =
        from === "callout"
          ? focusBracketLine
          : () => document.querySelector<HTMLElement>(`[data-swap-row="${card.id}"]`);
      setSwapTarget({ card, from });
      setDialogFromMenu(false);
      setDialog("swap");
    },
    [focusBracketLine],
  );
  // BRACKET-FIT: the callout's "Swap to fit" door, the same way out as its
  // Swap…: the Why sheet closes, and focus comes back to "Why?".
  const openTargetFit = useCallback(() => {
    closeFocusRef.current = focusBracketLine;
    setDialogFromMenu(false);
    setDialog("target-fit");
  }, [focusBracketLine]);
  // BRACKET-UP: Below your target's "Upgrade toward" door, Swap to fit's way out.
  const openTargetUp = useCallback(() => {
    closeFocusRef.current = focusBracketLine;
    setDialogFromMenu(false);
    setDialog("target-up");
  }, [focusBracketLine]);
  const openSwapIn = useCallback(
    (card: EditorCard, qty: number, from: "search" | "panel") => {
      // From search, focus goes back to the box either way (the add flow's
      // rule); a panel's opener keeps Base UI's default.
      closeFocusRef.current = from === "search" ? () => searchRef.current?.element() ?? null : null;
      setSwapInTarget({ card, qty, from });
      setDialogFromMenu(false);
      setDialog("swap-in");
    },
    [searchRef],
  );
  // Close the dialog and say where focus goes instead (null keeps what the
  // opener set). A sheet's swap landing (Y7b) and the baseline's reset
  // (FIRST-LIST) both end this way.
  const closeDialogTo = useCallback((focus: (() => HTMLElement | null) | null) => {
    if (focus) closeFocusRef.current = focus;
    setDialog(null);
  }, []);
  // Base UI's own return focus stands down whenever a target is set: it
  // resolves its target before the closing commit reaches the DOM.
  const sheetFinalFocus = useCallback(() => closeFocusRef.current === null, []);
  useEffect(() => {
    if (dialog !== null || closeFocusRef.current === null) return;
    const target = closeFocusRef.current();
    closeFocusRef.current = null;
    target?.focus();
  }, [dialog]);
  // The empty list's "Paste a list" door (Y2b): the Import dialog. Focus falls back to
  // Base UI's default on close (the door is gone once a list lands).
  const openImport = useCallback(() => {
    setDialogFromMenu(false);
    setDialog("import");
  }, []);
  // The first approval's "Share this deck" (Y2b): the existing dialog,
  // opened from the deck pane rather than the More menu.
  const openShare = useCallback(() => {
    setDialogFromMenu(false);
    setShareAt(null);
    setDialog("share");
  }, []);
  // The bracket line's "Why?" (Y4a, WAVE4 D5): the Why sheet, opened from
  // the deck pane — so focus goes back to "Why?" on close (Base UI's
  // default), never to the More trigger.
  const openBracket = useCallback(() => {
    setDialogFromMenu(false);
    setSheetAt(null);
    setSheetFrom(null);
    setDialog("bracket");
  }, []);
  // The goals line's "Change" / "Set one" in Suggestions (Y6a, WAVE4 D7 —
  // LATER row 175's door): the same sheet, opened at Your target, so a
  // target can be set before the list has found anything. Focus lands on
  // the target's choice and goes back to "Change" on close.
  const openGoals = useCallback(() => {
    setDialogFromMenu(false);
    setSheetAt("target");
    setSheetFrom(null);
    setDialog("bracket");
  }, []);
  // The Share dialog's bracket line (DECK-PREVIEW-BRACKET): "Declare a
  // bracket" / "Change" open the same sheet at Your target, one dialog at a
  // time. Closing the sheet brings the Share dialog back with focus on that
  // action, so the owner reads what link previews now say and copies the
  // link; once the Share dialog closes, focus goes to the header's Share
  // (the dialog's own opener is gone by then), never to the page.
  const focusShareButton = useCallback(
    () => document.querySelector<HTMLElement>("[data-slot=primary-slot] button"),
    [],
  );
  const declareFromShare = useCallback(() => {
    closeFocusRef.current = focusShareButton;
    setDialogFromMenu(false);
    setSheetAt("target");
    setSheetFrom("share");
    setDialog("bracket");
  }, [focusShareButton]);
  const closeBracket = useCallback(() => {
    if (sheetFrom === "share") {
      setShareAt("bracket");
      setDialog("share");
    } else {
      setDialog(null);
    }
  }, [sheetFrom]);
  // The goals line's "Fit my budget" in Suggestions (Y8): the Fit sheet —
  // More's "Fit my budget…" opens the same one through openFromHeader (focus
  // back to More). From the line, focus goes back to the line once the sheet
  // closes: its first button — "Fit my budget" while still over, "Change"
  // once the deck fits (the door itself is gone then).
  const openFit = useCallback(() => {
    closeFocusRef.current = () =>
      [...document.querySelectorAll<HTMLElement>("[data-slot=goals-line]")]
        .find((line) => !line.closest("[hidden]"))
        ?.querySelector<HTMLElement>("button") ?? null;
    setDialogFromMenu(false);
    setDialog("fit");
  }, []);
  // PRECON-CHANGES: the deck pane's "See changes": the sheet with both lists.
  // Focus goes back to that control once the sheet closes, by name (a click
  // doesn't focus a button everywhere, so "what was focused" can't be trusted).
  const openPreconChanges = useCallback(() => {
    closeFocusRef.current = () =>
      document.querySelector<HTMLElement>("[data-slot=precon-changes-line] button");
    setDialogFromMenu(false);
    setDialog("precon-changes");
  }, []);
  // FIRST-LIST: the same, from the hand-built deck's line.
  const openFirstListChanges = useCallback(() => {
    closeFocusRef.current = () =>
      document.querySelector<HTMLElement>("[data-slot=first-list-line] button");
    setDialogFromMenu(false);
    setDialog("first-list-changes");
  }, []);
  // The empty deck state's autofill door (W9b): never from the More menu,
  // so focus falls back to Base UI's default on close (the button may be
  // gone once the shell applies). No combo pinned — and no argument: the
  // door hands this straight to onClick.
  const openAutofill = useCallback(() => {
    setAutofillPin(null);
    setAutofillStartOwned(false);
    setDialogFromMenu(false);
    setDialog("autofill");
  }, []);
  // The Combo Radar's "Suggest full list" (X3): the same sheet, built
  // around one combo — its pieces always kept, shown and never dropped.
  const openComboAutofill = useCallback((pin: ComboPin) => {
    setAutofillPin(pin);
    setAutofillStartOwned(false);
    setDialogFromMenu(false);
    setDialog("autofill");
  }, []);
  const closeAutofill = useCallback(() => {
    setDialog(null);
    setAutofillPin(null);
    // COLLECTION-PAGE: the link's tick belongs to the sheet it opened.
    setAutofillStartOwned(false);
  }, []);

  return {
    dialog,
    setDialog,
    dialogFromMenu,
    setDialogFromMenu,
    moreRef,
    sheetAt,
    shareAt,
    swapTarget,
    swapInTarget,
    autofillPin,
    setAutofillPin,
    autofillStartOwned,
    setAutofillStartOwned,
    sheetFinalFocus,
    closeDialogTo,
    openShortcuts,
    openFromHeader,
    openSwap,
    openTargetFit,
    openTargetUp,
    openSwapIn,
    openImport,
    openShare,
    openBracket,
    openGoals,
    declareFromShare,
    closeBracket,
    openFit,
    openPreconChanges,
    openFirstListChanges,
    openAutofill,
    openComboAutofill,
    closeAutofill,
  };
}
