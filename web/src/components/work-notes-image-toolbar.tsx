import type { MouseEvent, PointerEvent } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getNodeByKey } from "lexical";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type ImageDisplaySize = "normal" | "large";

/** Minimal slice of MDXEditor's ImageNode used to switch display size. */
export type SizableImageNode = {
  setTitle(title: string | undefined): void;
  setWidthAndHeight(width: "inherit" | number, height: "inherit" | number): void;
};

/**
 * Normal: clears any dragged width and the `large` marker -> `![alt](url)`.
 * Large: clears dragged width and sets title `large` -> `![alt](url "large")`.
 */
export function applyImageDisplaySize(node: SizableImageNode, size: ImageDisplaySize) {
  node.setWidthAndHeight("inherit", "inherit");
  node.setTitle(size === "large" ? "large" : "");
}

function isSizable(node: unknown): node is SizableImageNode {
  return !!node && typeof (node as SizableImageNode).setTitle === "function" && typeof (node as SizableImageNode).setWidthAndHeight === "function";
}

const BUTTON =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-border px-3 text-sm font-medium shadow-sm lg:min-h-8 lg:px-2.5";
const keepSelection = (event: MouseEvent | PointerEvent) => event.preventDefault();

export function WorkNotesImageToolbar(props: { nodeKey?: string; title?: string; width?: number | "inherit" }) {
  const { nodeKey = "", title, width } = props;
  const [editor] = useLexicalComposerContext();
  const hasCustomWidth = typeof width === "number" && width > 0;
  const isLarge = !hasCustomWidth && title?.trim().toLowerCase() === "large";
  const isNormal = !hasCustomWidth && !isLarge;

  const update = (fn: (node: unknown) => void) => () => editor.update(() => fn($getNodeByKey(nodeKey)));
  const setSize = (size: ImageDisplaySize) =>
    update((node) => {
      if (isSizable(node)) applyImageDisplaySize(node, size);
    });

  const sizeButton = (label: string, size: ImageDisplaySize, active: boolean) => (
    <button
      type="button"
      aria-pressed={active}
      className={cn(BUTTON, active ? "bg-primary text-primary-foreground" : "bg-white/95 text-foreground")}
      onMouseDown={keepSelection}
      onPointerDown={keepSelection}
      onClick={setSize(size)}
    >
      {label}
    </button>
  );

  return (
    <div className="flex gap-1">
      {sizeButton("Normal", "normal", isNormal)}
      {sizeButton("Large", "large", isLarge)}
      <button
        type="button"
        aria-label="Delete image"
        title="Delete image"
        className={cn(BUTTON, "bg-white/95 text-foreground")}
        onMouseDown={keepSelection}
        onPointerDown={keepSelection}
        onClick={update((node) => (node as { remove?: () => void } | null)?.remove?.())}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
