import { useEffect, useState } from "react";
import { CardImage } from "@/components/cards/card-image";
import { Button } from "@/components/ui/button";
import { thumbnailUrl } from "@/lib/cards/images";
import { printingCaption, type GalleryPrinting } from "@/lib/cards/printings";
import type { EditorCard, EditorEntry } from "@/lib/decks/editor-state";

type Copy = { card: EditorCard; printingId?: string };
export type LastSwap = {
  incoming: Copy;
  outgoing: Copy;
  status: "ready" | "changed" | "restored";
  toastId: string;
  undo: (() => boolean) & { conflict: (entries: readonly EditorEntry[]) => string | undefined };
};

// Use the images at the time of the cut. Resolve set and collector number
// on demand only. Never silently substitute the default for a chosen print.
function SwapCopy({
  copy: { card, printingId },
  direction,
}: {
  copy: Copy;
  direction: "In" | "Out";
}) {
  const [caption, setCaption] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const fallback = printingId ? `Printing ${printingId}` : "Default printing";
    void (async () => {
      try {
        const response = await fetch(`/api/cards/${card.id}/printings`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const { printings }: { printings: GalleryPrinting[] } = await response.json();
        const chosen = printings.find((p) => (printingId ? p.id === printingId : p.isDefault));
        if (!controller.signal.aborted) setCaption(chosen ? printingCaption(chosen) : fallback);
      } catch {
        if (!controller.signal.aborted) setCaption(fallback);
      }
    })();
    return () => controller.abort();
  }, [card.id, printingId]);
  return (
    <div className="flex min-w-0 items-center gap-2 py-1.5">
      <CardImage
        src={thumbnailUrl(card.image)}
        alt=""
        width={146}
        height={204}
        className="h-auto w-9 shrink-0 rounded-sm"
      />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-medium">
          {direction} · {card.name} ×1
        </p>
        <p className="text-muted-foreground">{caption ?? "Checking printing…"}</p>
      </div>
    </div>
  );
}

export function SwapReceipt({ swap, reverse }: { swap: LastSwap; reverse?: boolean }) {
  const [open, setOpen] = useState(false);
  const { incoming, outgoing, status } = swap;
  const copies = status === "restored" ? [outgoing, incoming] : [incoming, outgoing];
  return (
    <div data-slot="last-swap" className="mt-1 text-xs">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="text-muted-foreground hover:text-foreground w-fit cursor-pointer content-center py-1.5 pointer-coarse:min-h-11">
          Last swap
        </summary>
        {open && (
          <div className="rounded-lg border bg-card/70 px-3 pb-2">
            {copies.map((copy, i) => (
              <div key={copy.card.id} className={i ? "border-t" : undefined}>
                <SwapCopy direction={i ? "Out" : "In"} copy={copy} />
              </div>
            ))}
            {status === "ready" && (
              <Button data-undo-swap="" size="sm" variant="outline" onClick={() => swap.undo()}>
                Undo swap
              </Button>
            )}
            {status === "changed" && (
              <p className="text-muted-foreground">
                Card edited since this swap. Kept your latest edit.
              </p>
            )}
          </div>
        )}
      </details>
      <p aria-live="polite" className="flex items-center gap-2">
        {status === "restored" && (
          <span
            aria-hidden
            className="relative inline-block h-8 w-9 shrink-0"
            data-restored=""
            data-reverse={reverse || undefined}
          >
            <i className="dw-sleeve dw-restored" />
            <i className="dw-sleeve dw-cut" />
          </span>
        )}
        {status === "restored" && `${outgoing.card.name} restored · ${incoming.card.name} out`}
      </p>
    </div>
  );
}
