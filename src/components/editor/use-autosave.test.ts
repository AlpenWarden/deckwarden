/**
 * useAutosave (P1.2): its three callbacks keep their identity across renders
 * — the editor's pagehide/unmount keepalive effect once depended on
 * `isDirty`, and a fresh arrow per render re-ran that effect's cleanup (a
 * keepalive PUT) on every render while dirty (LATER row 161) — and two marks
 * inside the delay are one save, a full delay after the last.
 *
 * The queue (2026-11-30, the reviewed plan's finding 2): saves run one at a
 * time, and only the newest queued one says how it ended. Before, the first
 * of two answering said "Saved" while the second had not started, and a
 * first that failed left "Save failed" on screen after a second one had
 * saved everything. Both orders of success and failure are pinned here, with
 * the retry and the edit that lands while a save is in flight.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAutosave } from "./use-autosave";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useAutosave", () => {
  it("markDirty, flush and isDirty survive re-renders; isDirty reads the live state", async () => {
    const save = vi.fn(async () => {});
    const { result, rerender } = renderHook(() => useAutosave(save));
    const first = result.current;
    expect(first.isDirty()).toBe(false);

    act(() => first.markDirty());
    rerender();
    expect(result.current.status).toBe("dirty");
    expect(result.current.isDirty).toBe(first.isDirty);
    expect(result.current.markDirty).toBe(first.markDirty);
    expect(result.current.flush).toBe(first.flush);
    expect(first.isDirty()).toBe(true);

    await act(async () => {
      await first.flush();
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(first.isDirty()).toBe(false);
    expect(result.current.status).toBe("saved");
  });

  it("two marks inside the delay are one save, a full delay after the last", async () => {
    const save = vi.fn(async () => {});
    const { result } = renderHook(() => useAutosave(save));
    act(() => result.current.markDirty());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    act(() => result.current.markDirty());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("saved");
  });
});

/** A promise the test settles by hand. */
function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A save callback whose every call waits for the test: `gates[n]` settles call n. */
function gatedSaves() {
  const gates: ReturnType<typeof deferred>[] = [];
  const save = vi.fn(() => {
    const gate = deferred();
    gates.push(gate);
    return gate.promise;
  });
  return { save, gates };
}

/** Save A in flight and save B queued behind it: an edit landed while A was out. */
async function twoQueued() {
  const { save, gates } = gatedSaves();
  const { result } = renderHook(() => useAutosave(save));
  let a!: Promise<void>;
  let b!: Promise<void>;
  act(() => result.current.markDirty());
  await act(async () => {
    a = result.current.flush();
  });
  expect(save).toHaveBeenCalledTimes(1);
  act(() => result.current.markDirty());
  await act(async () => {
    b = result.current.flush();
  });
  // Serialized: B has not started, and the slot says a save is on its way.
  expect(save).toHaveBeenCalledTimes(1);
  expect(result.current.status).toBe("saving");
  expect(result.current.isDirty()).toBe(false);
  return { result, save, gates, a, b };
}

const settle = (gate: ReturnType<typeof deferred>, how: "ok" | "fail") =>
  how === "ok" ? gate.resolve() : gate.reject(new Error("offline"));

describe("useAutosave — the newest queued save alone says how it ended", () => {
  it("the first of two queued saves answering leaves the slot on Saving: the second has yet to answer", async () => {
    const { result, save, gates, a, b } = await twoQueued();
    await act(async () => {
      gates[0].resolve();
      await a;
    });
    // B is running now, and nothing has told the player it is saved.
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("saving");
    await act(async () => {
      gates[1].resolve();
      await b;
    });
    expect(result.current.status).toBe("saved");
    expect(result.current.isDirty()).toBe(false);
  });

  it.each([
    { first: "ok", second: "ok", status: "saved", dirty: false },
    { first: "ok", second: "fail", status: "error", dirty: true },
    // The second save sends what the first could not: its success is the whole truth.
    { first: "fail", second: "ok", status: "saved", dirty: false },
    { first: "fail", second: "fail", status: "error", dirty: true },
  ] as const)(
    "first $first, second $second: Saving until the second answers, then $status",
    async ({ first, second, status, dirty }) => {
      const { result, save, gates, a, b } = await twoQueued();
      await act(async () => {
        settle(gates[0], first);
        await a;
      });
      expect(save).toHaveBeenCalledTimes(2);
      expect(result.current.status).toBe("saving");
      expect(result.current.isDirty()).toBe(false);
      await act(async () => {
        settle(gates[1], second);
        await b;
      });
      expect(result.current.status).toBe(status);
      expect(result.current.isDirty()).toBe(dirty);
      expect(save).toHaveBeenCalledTimes(2);
    },
  );

  it("a failed save stays dirty, and the retry that succeeds says Saved", async () => {
    const { save, gates } = gatedSaves();
    const { result } = renderHook(() => useAutosave(save));
    act(() => result.current.markDirty());
    let first!: Promise<void>;
    await act(async () => {
      first = result.current.flush();
    });
    await act(async () => {
      gates[0].reject(new Error("offline"));
      await first;
    });
    expect(result.current.status).toBe("error");
    expect(result.current.isDirty()).toBe(true);

    // Retry is a flush: the same callback, so it sends whatever was not acknowledged.
    let retry!: Promise<void>;
    await act(async () => {
      retry = result.current.flush();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("saving");
    await act(async () => {
      gates[1].resolve();
      await retry;
    });
    expect(result.current.status).toBe("saved");
    expect(result.current.isDirty()).toBe(false);
  });

  it("an edit made while a save is in flight stays Unsaved when that save answers, and the trailing debounce saves it", async () => {
    const { save, gates } = gatedSaves();
    const { result } = renderHook(() => useAutosave(save));
    act(() => result.current.markDirty());
    let first!: Promise<void>;
    await act(async () => {
      first = result.current.flush();
    });
    act(() => result.current.markDirty());
    expect(result.current.status).toBe("dirty");
    await act(async () => {
      gates[0].resolve();
      await first;
    });
    // The save that answered did not carry the new edit.
    expect(result.current.status).toBe("dirty");
    expect(result.current.isDirty()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("saving");
    await act(async () => {
      gates[1].resolve();
      await result.current.flush();
    });
    expect(result.current.status).toBe("saved");
    expect(result.current.isDirty()).toBe(false);
  });

  it("a flush with nothing new to send waits for the save in flight, so its caller can read the outcome", async () => {
    const { save, gates } = gatedSaves();
    const { result } = renderHook(() => useAutosave(save));
    act(() => result.current.markDirty());
    await act(async () => {
      void result.current.flush();
    });
    // A second caller (Save version, Restore, a game log) asks for a flush while that save is out.
    let waited = false;
    let second!: Promise<void>;
    await act(async () => {
      second = result.current.flush().then(() => {
        waited = true;
      });
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(waited).toBe(false);
    await act(async () => {
      gates[0].reject(new Error("offline"));
      await second;
    });
    expect(waited).toBe(true);
    expect(result.current.isDirty()).toBe(true);
    expect(result.current.status).toBe("error");
  });
});
