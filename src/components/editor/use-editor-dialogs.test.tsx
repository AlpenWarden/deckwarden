/**
 * useEditorDialogs (2026-11-30, the reviewed plan's finding 4): the editor's
 * one dialog slot and its focus rule, on their own. A menu-opened dialog is
 * marked for the More trigger and the header's Share is not; a door that
 * names its return target gets focus there after the close commits, and
 * Base UI's own return stands down meanwhile; the Why sheet opened from the
 * Share dialog brings that dialog back at its bracket line; and the
 * autofill sheet's pinned combo and ticked box never outlive the sheet.
 */
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { createRef, type RefObject } from "react";
import { afterEach, describe, expect, it } from "vitest";

import type { SearchPaneHandle } from "@/components/editor/search-pane";
import type { ComboPin } from "@/lib/combos/view";
import type { EditorCard } from "@/lib/decks/editor-state";

import { useEditorDialogs } from "./use-editor-dialogs";

afterEach(cleanup);

const card = { id: "card-1", name: "Sol Ring" } as EditorCard;
const pin = { key: "combo-1" } as unknown as ComboPin;

function setup(searchRef: RefObject<SearchPaneHandle | null> = createRef<SearchPaneHandle>()) {
  return renderHook(() => useEditorDialogs({ searchRef }));
}

describe("useEditorDialogs — who opened it", () => {
  it("a dialog opened from the More menu is marked for the More trigger; the header's Share is not", () => {
    const { result } = setup();
    act(() => result.current.openFromHeader("details"));
    expect(result.current.dialog).toBe("details");
    expect(result.current.dialogFromMenu).toBe(true);

    act(() => result.current.openFromHeader("share"));
    expect(result.current.dialog).toBe("share");
    expect(result.current.dialogFromMenu).toBe(false);
    expect(result.current.shareAt).toBeNull();
  });

  it("a door in the page opens its dialog unmarked, whatever was open before", () => {
    const { result } = setup();
    act(() => result.current.openFromHeader("history"));
    act(() => result.current.openImport());
    expect(result.current.dialog).toBe("import");
    expect(result.current.dialogFromMenu).toBe(false);
    act(() => result.current.openShortcuts());
    expect(result.current.dialog).toBe("shortcuts");
    expect(result.current.dialogFromMenu).toBe(false);
  });
});

describe("useEditorDialogs — where focus goes on close", () => {
  it("a named target gets focus once the dialog has closed, and Base UI's own return stands down for it", () => {
    render(<button data-testid="target">Target</button>);
    const target = document.querySelector<HTMLElement>("[data-testid=target]")!;
    const { result } = setup();
    act(() => result.current.openImport());
    // No target named: Base UI's default return stands.
    expect(result.current.sheetFinalFocus()).toBe(true);

    act(() => result.current.closeDialogTo(() => target));
    expect(result.current.dialog).toBeNull();
    expect(document.activeElement).toBe(target);
    // Spent: the next dialog starts with Base UI's default again.
    expect(result.current.sheetFinalFocus()).toBe(true);
  });

  it("Swap in… from search hands focus back to the search box; from a panel it keeps the default", () => {
    render(<input data-testid="box" aria-label="Card search" />);
    const box = document.querySelector<HTMLElement>("[data-testid=box]")!;
    const searchRef = { current: { element: () => box } as unknown as SearchPaneHandle };
    const { result } = setup(searchRef);

    act(() => result.current.openSwapIn(card, 2, "search"));
    expect(result.current.dialog).toBe("swap-in");
    expect(result.current.swapInTarget).toEqual({ card, qty: 2, from: "search" });
    expect(result.current.sheetFinalFocus()).toBe(false);
    act(() => result.current.closeDialogTo(null));
    expect(document.activeElement).toBe(box);

    box.blur();
    act(() => result.current.openSwapIn(card, 1, "panel"));
    expect(result.current.sheetFinalFocus()).toBe(true);
    act(() => result.current.closeDialogTo(null));
    expect(document.activeElement).not.toBe(box);
  });

  it("a row's Swap… comes back to that row's button, by its card", () => {
    render(<button data-swap-row="card-1">Swap…</button>);
    const row = document.querySelector<HTMLElement>("[data-swap-row=card-1]")!;
    const { result } = setup();
    act(() => result.current.openSwap(card, "row"));
    expect(result.current.dialog).toBe("swap");
    expect(result.current.swapTarget).toEqual({ card, from: "row" });
    act(() => result.current.setDialog(null));
    expect(document.activeElement).toBe(row);
  });
});

describe("useEditorDialogs — the Why sheet and the Share dialog", () => {
  it("opened from the Share dialog at Your target, its close brings Share back at the bracket line", () => {
    const { result } = setup();
    act(() => result.current.openFromHeader("share"));
    act(() => result.current.declareFromShare());
    expect(result.current.dialog).toBe("bracket");
    expect(result.current.sheetAt).toBe("target");

    act(() => result.current.closeBracket());
    expect(result.current.dialog).toBe("share");
    expect(result.current.shareAt).toBe("bracket");
  });

  it("opened from the bracket line or the goals line, its close just closes", () => {
    const { result } = setup();
    act(() => result.current.openBracket());
    expect(result.current.sheetAt).toBeNull();
    act(() => result.current.closeBracket());
    expect(result.current.dialog).toBeNull();

    act(() => result.current.openGoals());
    expect(result.current.dialog).toBe("bracket");
    expect(result.current.sheetAt).toBe("target");
    act(() => result.current.closeBracket());
    expect(result.current.dialog).toBeNull();
  });
});

describe("useEditorDialogs — the autofill sheet's own facts", () => {
  it("a combo's sheet is pinned; closing it clears the pin and the ticked box", () => {
    const { result } = setup();
    act(() => result.current.openComboAutofill(pin));
    expect(result.current.dialog).toBe("autofill");
    expect(result.current.autofillPin).toBe(pin);

    act(() => result.current.setAutofillStartOwned(true));
    act(() => result.current.closeAutofill());
    expect(result.current.dialog).toBeNull();
    expect(result.current.autofillPin).toBeNull();
    expect(result.current.autofillStartOwned).toBe(false);
  });

  it("More → Autofill… and the empty deck's door open the plain sheet, never a pinned or ticked one", () => {
    const { result } = setup();
    act(() => {
      result.current.setAutofillPin(pin);
      result.current.setAutofillStartOwned(true);
    });
    act(() => result.current.openFromHeader("autofill"));
    expect(result.current.autofillPin).toBeNull();
    expect(result.current.autofillStartOwned).toBe(false);
    expect(result.current.dialogFromMenu).toBe(true);

    act(() => {
      result.current.setAutofillPin(pin);
      result.current.setAutofillStartOwned(true);
    });
    act(() => result.current.openAutofill());
    expect(result.current.autofillPin).toBeNull();
    expect(result.current.autofillStartOwned).toBe(false);
    expect(result.current.dialogFromMenu).toBe(false);
  });
});
