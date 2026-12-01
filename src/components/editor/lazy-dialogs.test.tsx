/**
 * createLazyDialog (2026-11-30, the reviewed plan's finding 5): a dialog
 * whose module is fetched on demand, in the editor's own terms. Nothing
 * renders until the chunk is here; a later open renders at once; a preload
 * and the open share one fetch; and a fetch that fails is reported to the
 * caller, never thrown, and asked again on the next open (React.lazy would
 * keep the rejection for good and take the editor's error boundary with it).
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createLazyDialog } from "./lazy-dialogs";

afterEach(cleanup);

function Sheet({ title }: { title: string }) {
  return <div role="dialog" aria-label={title} />;
}
type SheetModule = { Sheet: typeof Sheet };

/** A dynamic import the test settles by hand, one gate per call. */
function gatedImport() {
  const gates: { resolve: () => void; reject: () => void }[] = [];
  const load = vi.fn(
    () =>
      new Promise<SheetModule>((resolve, reject) => {
        gates.push({
          resolve: () => resolve({ Sheet }),
          reject: () => reject(new Error("Loading chunk failed")),
        });
      }),
  );
  return { load, gates };
}
const settle = () => act(async () => {});
const dialog = () => screen.queryByRole("dialog", { name: "Deck history" });

describe("createLazyDialog", () => {
  it("renders nothing until the chunk arrives, then the dialog with its props", async () => {
    const { load, gates } = gatedImport();
    const { Dialog } = createLazyDialog(load, (m) => m.Sheet);
    const failed = vi.fn();
    render(<Dialog title="Deck history" onLoadFailed={failed} />);
    expect(load).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();

    gates[0].resolve();
    await settle();
    expect(dialog()).not.toBeNull();
    expect(failed).not.toHaveBeenCalled();
  });

  it("once loaded, a later open renders on its first commit and fetches nothing", async () => {
    const { load, gates } = gatedImport();
    const { Dialog } = createLazyDialog(load, (m) => m.Sheet);
    const first = render(<Dialog title="Deck history" onLoadFailed={() => {}} />);
    gates[0].resolve();
    await settle();
    first.unmount();

    render(<Dialog title="Deck history" onLoadFailed={() => {}} />);
    // No await: the component was already here.
    expect(dialog()).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("a preload and the open that follows share one fetch", async () => {
    const { load, gates } = gatedImport();
    const { Dialog, preload } = createLazyDialog(load, (m) => m.Sheet);
    preload();
    preload();
    expect(load).toHaveBeenCalledTimes(1);

    render(<Dialog title="Deck history" onLoadFailed={() => {}} />);
    expect(load).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    gates[0].resolve();
    await settle();
    expect(dialog()).not.toBeNull();
  });

  it("a chunk that fails to arrive is handed to the caller, renders nothing, and is asked again on the next open", async () => {
    const { load, gates } = gatedImport();
    const { Dialog } = createLazyDialog(load, (m) => m.Sheet);
    const failed = vi.fn();
    const first = render(<Dialog title="Deck history" onLoadFailed={failed} />);
    gates[0].reject();
    await settle();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    // The editor closes the dialog on that call.
    first.unmount();

    render(<Dialog title="Deck history" onLoadFailed={failed} />);
    expect(load).toHaveBeenCalledTimes(2);
    gates[1].resolve();
    await settle();
    expect(dialog()).not.toBeNull();
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("a preload that fails is silent: the open asks again, and reports only its own failure", async () => {
    const { load, gates } = gatedImport();
    const { Dialog, preload } = createLazyDialog(load, (m) => m.Sheet);
    preload();
    gates[0].reject();
    await settle();

    const failed = vi.fn();
    render(<Dialog title="Deck history" onLoadFailed={failed} />);
    expect(load).toHaveBeenCalledTimes(2);
    expect(failed).not.toHaveBeenCalled();
    gates[1].resolve();
    await settle();
    expect(dialog()).not.toBeNull();
  });

  it("closed before the chunk arrives: nothing is rendered or reported afterwards", async () => {
    const { load, gates } = gatedImport();
    const { Dialog } = createLazyDialog(load, (m) => m.Sheet);
    const failed = vi.fn();
    const view = render(<Dialog title="Deck history" onLoadFailed={failed} />);
    view.unmount();
    gates[0].reject();
    await settle();
    expect(failed).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
