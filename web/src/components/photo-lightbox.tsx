import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type LightboxPhoto = { src: string; alt: string };

const CONTROL =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-white/25 bg-slate-900/80 px-3 text-white hover:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

export function PhotoLightbox({ open, photos, index, onIndexChange, onClose }: {
  open: boolean;
  photos: LightboxPhoto[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const [zoomed, setZoomed] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const count = photos.length;
  const current = photos[Math.min(Math.max(index, 0), Math.max(count - 1, 0))];

  // Reset to Fit when switching photos or reopening.
  useEffect(() => setZoomed(false), [index, open]);

  const go = (delta: number) => {
    if (count > 1) onIndexChange((index + delta + count) % count);
  };

  return (
    <Dialog open={open && !!current} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="max-w-5xl border-none bg-slate-950 p-2"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") go(-1);
          else if (event.key === "ArrowRight") go(1);
        }}
      >
        <DialogTitle className="sr-only">Photo preview</DialogTitle>
        <DialogDescription className="sr-only">{current?.alt ?? "Photo preview"}</DialogDescription>
        {current ? (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-white" aria-live="polite">
                {count > 1 ? `${index + 1} / ${count}` : ""}
              </span>
              <div className="flex gap-2">
                <button type="button" className={CONTROL} aria-pressed={zoomed} onClick={() => setZoomed((z) => !z)}>
                  {zoomed ? "Fit" : "100%"}
                </button>
                <button type="button" className={cn(CONTROL, "text-xl")} aria-label="Close" onClick={onClose}>
                  ×
                </button>
              </div>
            </div>
            <div className="relative">
              <div
                data-testid="lightbox-viewport"
                className={cn("max-h-[85vh] rounded-md", zoomed ? "block overflow-auto" : "flex items-center justify-center overflow-hidden")}
                onTouchStart={(event) => {
                  const t = event.touches[0];
                  touchStart.current = !zoomed && t ? { x: t.clientX, y: t.clientY } : null;
                }}
                onTouchEnd={(event) => {
                  const start = touchStart.current;
                  const t = event.changedTouches[0];
                  touchStart.current = null;
                  if (!start || !t || zoomed) return;
                  const dx = t.clientX - start.x;
                  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(t.clientY - start.y)) go(dx < 0 ? 1 : -1);
                }}
              >
                <img
                  src={current.src}
                  alt={current.alt}
                  onClick={() => setZoomed((z) => !z)}
                  className={cn(
                    "w-auto h-auto object-contain",
                    zoomed ? "max-w-none max-h-none cursor-zoom-out" : "max-h-[80vh] max-w-full cursor-zoom-in mx-auto"
                  )}
                />
              </div>
              {count > 1 ? (
                <>
                  <button type="button" className={cn(CONTROL, "absolute left-2 top-1/2 -translate-y-1/2 text-xl")} aria-label="Previous photo" onClick={() => go(-1)}>
                    ←
                  </button>
                  <button type="button" className={cn(CONTROL, "absolute right-2 top-1/2 -translate-y-1/2 text-xl")} aria-label="Next photo" onClick={() => go(1)}>
                    →
                  </button>
                </>
              ) : null}
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
