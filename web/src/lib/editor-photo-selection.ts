import { $createImageNode } from "@mdxeditor/editor";
import {
  $createRangeSelection, $getNodeByKey, $getRoot, $getSelection, $insertNodes,
  $isElementNode, $isRangeSelection, $setSelection, HISTORY_PUSH_TAG,
  type BaseSelection, type LexicalEditor
} from "lexical";
import type { UploadedEditorPhoto } from "@/lib/editor-photo-upload";
import { DEFAULT_MARKDOWN_IMAGE_TITLE, markdownImageAltText } from "@/lib/markdown-image-metadata";

export type PhotoBookmark = { editor: LexicalEditor; selection: BaseSelection | null };

/** A dialog or picker can outlive edits to the document; deleted selections fall back to the end. */
function restoreSelection(selection: BaseSelection | null) {
  const next = selection?.clone();
  if (next && $isRangeSelection(next)) {
    for (const point of [next.anchor, next.focus]) {
      const node = $getNodeByKey(point.key);
      if (!node?.isAttached()) { $getRoot().selectEnd(); return; }
      const size = $isElementNode(node) ? node.getChildrenSize() : node.getTextContentSize();
      point.set(point.key, Math.min(point.offset, size), point.type);
    }
    $setSelection(next);
  } else if (next && next.getNodes().every((node) => node.isAttached())) {
    $setSelection(next);
  } else {
    $getRoot().selectEnd();
  }
}

/**
 * Focus the contenteditable first, then write the caret in one focus-tagged update.
 * Focusing after the caret is written lets the focus step move it (jsdom always collapses to
 * the start on focus(); browsers may do the same when the DOM selection was elsewhere), and a
 * separate editor.focus() update would re-read that moved DOM selection.
 */
export function focusPhotoBookmark(bookmark: PhotoBookmark | null) {
  const { editor, selection } = bookmark ?? {};
  const root = editor?.getRootElement();
  if (!editor || !root?.isConnected) return;
  if (root.ownerDocument.activeElement !== root) root.focus({ preventScroll: true });
  editor.update(() => {
    restoreSelection(selection ?? null);
    editor.focus(undefined, { defaultSelection: "rootEnd" });
  }, { discrete: true });
}

/** One Lexical transaction gives the whole batch a normal, independent Undo step. */
export function insertEditorPhotos(bookmark: PhotoBookmark, photos: UploadedEditorPhoto[]): PhotoBookmark {
  if (!photos.length) return bookmark;
  let selection: BaseSelection | null = bookmark.selection;
  bookmark.editor.update(() => {
    restoreSelection(bookmark.selection);
    // Emit images exactly as the work-order pages normalize them. Otherwise the page echoes back a
    // different markdown string, AIMarkdownEditor calls setMarkdown, and MDXEditor re-imports the
    // whole document: every node is replaced and the caret jumps to the top.
    const nodes = photos.map(({ file, src }) => $createImageNode({ src, altText: markdownImageAltText(file.name), title: DEFAULT_MARKDOWN_IMAGE_TITLE }));
    $insertNodes(nodes);
    const last = nodes[nodes.length - 1];
    last.selectNext(0, 0);
    selection = $getSelection()?.clone() ?? null;
  }, { discrete: true, tag: HISTORY_PUSH_TAG });
  const after = { editor: bookmark.editor, selection };
  focusPhotoBookmark(after);
  return after;
}

/** Chromium/WebKit expose caretRangeFromPoint; Firefox exposes caretPositionFromPoint. */
export function photoBookmarkAtPoint(editor: LexicalEditor, x: number, y: number): PhotoBookmark {
  const root = editor.getRootElement();
  const doc = root?.ownerDocument as (Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  }) | undefined;
  let range = doc?.caretRangeFromPoint?.(x, y) ?? null;
  if (!range && doc?.caretPositionFromPoint) {
    const position = doc.caretPositionFromPoint(x, y);
    if (position) {
      range = doc.createRange();
      range.setStart(position.offsetNode, position.offset);
      range.collapse(true);
    }
  }
  let selection: BaseSelection | null = null;
  editor.read(() => {
    if (range && root?.contains(range.startContainer)) {
      const next = $createRangeSelection();
      next.applyDOMRange(range);
      selection = next;
    } else {
      selection = $getSelection()?.clone() ?? null;
    }
  });
  return { editor, selection };
}
