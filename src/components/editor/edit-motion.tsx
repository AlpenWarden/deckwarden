import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { EditorEntry } from "@/lib/decks/editor-state";

export type Moment = {
  entries: EditorEntry[];
  kind: "edit" | "reverse" | "move";
  signal: AbortSignal;
};

// Sample only the activating click. Keyboard, synthetic activations and
// delayed network completions cannot inherit an earlier pointer gesture.
export function useEditMotion() {
  const [moment, setMoment] = useState<Moment | null>(null);
  const click = useRef(false);
  const previous = useRef(-Infinity);
  const current = useRef<AbortController | null>(null);
  const cancel = useCallback(() => {
    click.current = false;
    if (!current.current) return;
    current.current.abort();
    current.current = null;
    setMoment(null);
  }, []);
  useLayoutEffect(() => {
    const begin = (event: MouseEvent) => {
      click.current = event.detail > 0;
      window.setTimeout(end, 0);
    };
    const end = () => {
      click.current = false;
    };
    const lifetime = new AbortController();
    const options = { signal: lifetime.signal, capture: true };
    window.addEventListener("click", begin, options);
    window.addEventListener("click", end, { signal: lifetime.signal });
    // A scroll event also fires on focus return and layout shifts. Cancel
    // on an actual scroll gesture so those changes don't eat the seal.
    for (const name of [
      "pointerdown",
      "pointercancel",
      "keydown",
      "dragstart",
      "resize",
      "pagehide",
      "visibilitychange",
      "wheel",
      "touchmove",
    ])
      window.addEventListener(name, cancel, options);
    window
      .matchMedia?.("(prefers-reduced-motion: reduce)")
      .addEventListener?.("change", cancel, options);
    return () => {
      lifetime.abort();
      current.current?.abort();
    };
  }, [cancel]);
  const record = useCallback(
    (entries: EditorEntry[], kind: Moment["kind"]) => {
      const pointer = click.current;
      cancel();
      const now = performance.now();
      const burst = now - previous.current < 150;
      previous.current = now;
      if (
        !pointer ||
        burst ||
        document.hidden ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      )
        return;
      const controller = new AbortController();
      current.current = controller;
      const timer = window.setTimeout(cancel, 420);
      controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      setMoment({ entries, kind, signal: controller.signal });
    },
    [cancel],
  );
  return { moment, record, current };
}

function marker(name: string) {
  const el = document.querySelector<HTMLElement>(`[data-pile="${name}"]`);
  const rect = el?.getBoundingClientRect();
  if (!rect?.width || rect.top < 0 || rect.bottom > innerHeight) return null;
  const x = rect.left + rect.width / 2,
    y = rect.top + rect.height / 2;
  return document.elementFromPoint(x, y) === el ? { x, y } : null;
}

// The toast can outlive its editor. Abort removes its one decorative layer
// immediately. A hidden Search pane gets a short hop inside the confirmation.
export function MoveNotice({ text, signal }: { text: string; signal?: AbortSignal }) {
  const [path] = useState<{ local: boolean; style?: CSSProperties } | null>(() => {
    if (!signal || signal.aborted) return null;
    const from = marker("maybe"),
      to = marker("deck");
    if (!from || !to) return { local: true };
    return {
      local: false,
      style: {
        left: to.x - 5,
        top: to.y - 7,
        "--dx": `${from.x - to.x}px`,
        "--dy": `${from.y - to.y}px`,
      } as CSSProperties,
    };
  });
  const [done, setDone] = useState(false);
  useLayoutEffect(() => {
    const stop = () => setDone(true);
    signal?.addEventListener("abort", stop);
    return () => signal?.removeEventListener("abort", stop);
  }, [signal]);
  const sleeve =
    path && !done && !signal?.aborted ? (
      <i
        aria-hidden
        className="dw-sleeve dw-transfer"
        style={path.style}
        onAnimationEnd={() => setDone(true)}
      />
    ) : null;
  return (
    <span className="relative">
      {path?.local ? sleeve : sleeve && createPortal(sleeve, document.body)}
      {text}
    </span>
  );
}
