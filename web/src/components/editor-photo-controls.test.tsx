import { useEffect, useState } from "react";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addComposerChild$, realmPlugin } from "@mdxeditor/editor";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getRoot, $getSelection, $isRangeSelection, $isTextNode, type LexicalEditor } from "lexical";
import { AIMarkdownEditor } from "./ai-markdown-editor";
import { workNotesEditorPlugins } from "./work-notes-editor-config";
import { apiClient } from "@/lib/api/client";
import { compressPhotoForUpload } from "@/lib/photo-compress";
import { normalizeMarkdownImageMetadata } from "@/lib/markdown-image-metadata";

vi.mock("@/lib/photo-compress", () => ({ compressPhotoForUpload: vi.fn(async (file: File) => file) }));
let lexicalEditor: LexicalEditor;
function CaptureEditor() {
  const [editor] = useLexicalComposerContext();
  useEffect(() => { lexicalEditor = editor; }, [editor]);
  return null;
}
const capturePlugin = realmPlugin({ init: (realm) => realm.pub(addComposerChild$, CaptureEditor) });
const plugins = [...workNotesEditorPlugins, capturePlugin()];
const changed = vi.fn();
function Editor({ initial = "Before after", normalize = (value: string) => value }: { initial?: string; normalize?: (value: string) => string }) {
  const [markdown, setMarkdown] = useState(initial);
  return <AIMarkdownEditor markdown={markdown} onChange={(value) => { changed(value); setMarkdown(normalize(value)); }} plugins={plugins} />;
}
function select(offset: number) {
  act(() => lexicalEditor.update(() => {
    const text = $getRoot().getFirstDescendant();
    if ($isTextNode(text)) text.select(offset, offset);
  }, { discrete: true }));
}
function galleryFiles(container: HTMLElement, files: File[]) {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Gallery: choose photos" }));
  fireEvent.click(screen.getByRole("button", { name: "Gallery: choose photos" }));
  const input = container.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
  fireEvent.change(input, { target: { files } });
}
const photos = ["one.jpg", "two.jpg", "three.jpg"].map((name) => new File([name], name, { type: "image/jpeg" }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("DragEvent", MouseEvent);
  vi.stubGlobal("ClipboardEvent", Event);
  vi.spyOn(apiClient, "uploadMarkdownImage").mockImplementation(async (file) => ({ url: `/${file.name}` }));
  window.matchMedia ??= vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() });
  Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("editor photo controls", () => {
  it("renders labelled Camera/Gallery and direct multi-photo and device-camera inputs", () => {
    const { container } = render(<Editor />);
    expect(screen.getByRole("button", { name: "Camera: take photos" })).toHaveTextContent("Camera");
    expect(screen.getByRole("button", { name: "Gallery: choose photos" })).toHaveTextContent("Gallery");
    expect(screen.queryByRole("button", { name: "Insert image" })).toBeNull();
    const input = container.querySelector('input[type="file"][multiple]');
    expect(input).toHaveAttribute("accept", "image/*");
    expect(input).not.toHaveAttribute("capture");
    expect(container.querySelector('input[capture="environment"]')).toHaveAttribute("accept", "image/*");
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Gallery: choose photos" }));
    expect(click).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Camera: take photos" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "Gallery: choose photos" })).toHaveAttribute("tabindex", "0");
  });

  it("inserts a gallery batch at the saved cursor in order, restores focus, and supports toolbar Undo", async () => {
    const { container } = render(<Editor />);
    select(7);
    let finish!: (value: { url: string }) => void;
    vi.mocked(apiClient.uploadMarkdownImage).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    galleryFiles(container, photos.slice(0, 2));
    expect(await screen.findByRole("status")).toHaveTextContent("Uploading 1 of 2…");
    select(0);
    await act(async () => finish({ url: "/one.jpg" }));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/two.jpg")));
    const markdown = changed.mock.lastCall![0] as string;
    expect(markdown.indexOf("Before")).toBeLessThan(markdown.indexOf("/one.jpg"));
    expect(markdown.indexOf("/one.jpg")).toBeLessThan(markdown.indexOf("/two.jpg"));
    expect(markdown.indexOf("/two.jpg")).toBeLessThan(markdown.indexOf("after"));
    expect(compressPhotoForUpload).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(container.querySelector('[contenteditable="true"]')).toHaveFocus());
    fireEvent.click(screen.getByRole("radio", { name: /^Undo/i }));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith("Before after"));
  });

  it("appends when never focused and retries only failures immediately after successful photos without duplication", async () => {
    const { container } = render(<Editor />);
    vi.mocked(apiClient.uploadMarkdownImage).mockRejectedValueOnce(new Error("SVG images are not supported."));
    galleryFiles(container, photos);
    const status = await screen.findByText("2 added. 1 photo did not upload.");
    expect(status.closest('[role="status"]')).toHaveAttribute("title", expect.stringContaining("SVG"));
    expect(changed.mock.lastCall![0]).toMatch(/^Before after/);
    select(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/one.jpg")));
    const markdown = changed.mock.lastCall![0] as string;
    expect(markdown.indexOf("/three.jpg")).toBeLessThan(markdown.indexOf("/one.jpg"));
    expect(markdown.match(/\/two.jpg/g)).toHaveLength(1);
    expect(apiClient.uploadMarkdownImage).toHaveBeenCalledTimes(4);
    expect(vi.mocked(apiClient.uploadMarkdownImage).mock.calls[3][0]).toBe(photos[0]);
  });

  it("Cancel clears failed files without retrying", async () => {
    const { container } = render(<Editor />);
    vi.mocked(apiClient.uploadMarkdownImage).mockRejectedValue(new Error("offline"));
    galleryFiles(container, [photos[0]]);
    await screen.findByText("1 photo did not upload.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(apiClient.uploadMarkdownImage).toHaveBeenCalledOnce();
  });

  it("leaves the caret after the last photo", async () => {
    const { container } = render(<Editor />);
    select(7);
    galleryFiles(container, photos.slice(0, 2));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/two.jpg")));
    act(() => lexicalEditor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) selection.insertText("continued ");
    }, { discrete: true }));
    const markdown = changed.mock.lastCall![0] as string;
    expect(markdown.indexOf("/two.jpg")).toBeLessThan(markdown.indexOf("continued"));
    expect(markdown.indexOf("continued")).toBeLessThan(markdown.indexOf("after"));
  });

  it("returns camera focus to the saved editor caret on Escape and uses the same upload flow for device-camera files", async () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    const { container } = render(<Editor />);
    select(7);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Camera: take photos" }));
    fireEvent.click(screen.getByRole("button", { name: "Camera: take photos" }));
    await screen.findByText(/Camera is blocked or not available/);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(container.querySelector('[contenteditable="true"]')).toHaveFocus());
    expect(apiClient.uploadMarkdownImage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Camera: take photos" }));
    await screen.findByRole("button", { name: "Use device camera" });
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Use device camera" }));
    expect(click).toHaveBeenCalledOnce();
    fireEvent.change(container.querySelector('input[capture="environment"]')!, { target: { files: [photos[0]] } });
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/one.jpg")));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(compressPhotoForUpload).toHaveBeenCalledWith(photos[0]);
    const markdown = changed.mock.lastCall![0] as string;
    expect(markdown.indexOf("Before")).toBeLessThan(markdown.indexOf("/one.jpg"));
    expect(markdown.indexOf("/one.jpg")).toBeLessThan(markdown.indexOf("after"));
  });

  it("leaves text/HTML paste to the editor and handles image clipboard items in order", async () => {
    const { container } = render(<Editor />);
    const editable = container.querySelector('[contenteditable="true"]')!;
    select(7);
    const observed: boolean[] = [];
    editable.addEventListener("paste", (event) => observed.push(event.defaultPrevented), true);
    fireEvent.paste(editable, { clipboardData: { files: [], items: [{ kind: "string", type: "text/plain" }], getData: (type: string) => type === "text/plain" ? "pasted text" : "", types: ["text/plain"] } });
    expect(observed).toEqual([false]);
    expect(apiClient.uploadMarkdownImage).not.toHaveBeenCalled();
    fireEvent.paste(editable, { clipboardData: { files: [], items: [{ kind: "string", type: "text/html" }], getData: (type: string) => type === "text/html" ? "<b>HTML text</b>" : "", types: ["text/html"] } });
    expect(observed).toEqual([false, false]);
    // Office copies add an image rendering of the text; the editor must still paste the text.
    const officeData: Record<string, string> = { "text/plain": "Cell text", "text/html": "<table><tr><td>Cell text</td></tr></table>" };
    fireEvent.paste(editable, { clipboardData: { files: [photos[2]], items: [], getData: (type: string) => officeData[type] ?? "", types: ["text/plain", "text/html", "Files"] } });
    expect(observed).toEqual([false, false, false]);
    expect(apiClient.uploadMarkdownImage).not.toHaveBeenCalled();
    // A copied web image carries an <img> HTML fragment beside the file: that is a photo paste.
    const webImage = createEvent.paste(editable, { clipboardData: { files: [photos[2]], items: [], getData: (type: string) => type === "text/html" ? '<img src="https://example.com/a.jpg">' : type === "text/plain" ? "https://example.com/a.jpg" : "" } });
    fireEvent(editable, webImage);
    expect(webImage.defaultPrevented).toBe(true);
    await waitFor(() => expect(apiClient.uploadMarkdownImage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/three.jpg")));
    vi.mocked(apiClient.uploadMarkdownImage).mockClear();
    const event = createEvent.paste(editable, { clipboardData: { items: [...photos.slice(0, 2).map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })), { kind: "string", type: "text/plain" }] } });
    fireEvent(editable, event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(apiClient.uploadMarkdownImage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/two.jpg")));
  });

  it("drops multiple files at the pointer position", async () => {
    const { container } = render(<Editor />);
    const editable = container.querySelector('[contenteditable="true"]')!;
    const text = editable.querySelector("p span[data-lexical-text]")!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 7);
    range.collapse(true);
    Object.defineProperty(document, "caretRangeFromPoint", { configurable: true, value: vi.fn(() => range) });
    select(0);
    fireEvent.drop(editable, { dataTransfer: { files: photos.slice(0, 2), items: [] }, clientX: 20, clientY: 30 });
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/two.jpg")));
    expect(document.caretRangeFromPoint).toHaveBeenCalledWith(20, 30);
    const markdown = changed.mock.lastCall![0] as string;
    expect(markdown.indexOf("Before")).toBeLessThan(markdown.indexOf("/one.jpg"));
    expect(markdown.indexOf("/two.jpg")).toBeLessThan(markdown.indexOf("after"));
  });
  // The work-order pages feed each change back through normalizeMarkdownImageMetadata. A photo
  // that does not round-trip unchanged makes AIMarkdownEditor re-import the document, which
  // replaced every node and dropped the caret at the top (seen in Chrome inside a list item).
  describe("inside a bulleted list item on a page that normalizes image metadata", () => {
    const listMarkdown = "- Left channel has hum\n- Gets worse when warm";
    function typeAtCaret(text: string) {
      act(() => lexicalEditor.update(() => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) selection.insertText(text);
      }, { discrete: true }));
    }
    function expectPhotoThenTypingInFirstItem(src: string) {
      const markdown = changed.mock.lastCall![0] as string;
      expect(markdown.indexOf("Left channel has hum")).toBeLessThan(markdown.indexOf(src));
      expect(markdown.indexOf(src)).toBeLessThan(markdown.indexOf(" TYPED"));
      expect(markdown.indexOf(" TYPED")).toBeLessThan(markdown.indexOf("Gets worse when warm"));
      expect(markdown.split("\n")[0]).toContain(" TYPED");
    }
    function renderList() {
      const result = render(<Editor initial={listMarkdown} normalize={normalizeMarkdownImageMetadata} />);
      select(20);
      return result;
    }

    it("emits photos that survive the page's normalization unchanged", async () => {
      const { container } = renderList();
      let uploads = 0;
      vi.mocked(apiClient.uploadMarkdownImage).mockImplementation(async () => ({ url: `https://files.example/markdown-temp/${++uploads}.jpg?X-Amz-Signature=abc&X-Amz-Expires=43200` }));
      galleryFiles(container, [photos[0], new File(["x"], " site [before] \\ 2.jpg ", { type: "image/jpeg" })]);
      await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("markdown-temp/2.jpg")));
      const markdown = changed.mock.lastCall![0] as string;
      expect(markdown).toContain('![one.jpg](https://files.example/markdown-temp/1.jpg?X-Amz-Signature=abc\\&X-Amz-Expires=43200 "Image")');
      expect(markdown).toContain("![site before 2.jpg](");
      expect(normalizeMarkdownImageMetadata(markdown)).toBe(markdown);
    });

    it("Gallery inserts at the caret and typing continues after the photo", async () => {
      const { container } = renderList();
      galleryFiles(container, photos.slice(0, 2));
      await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/two.jpg")));
      await waitFor(() => expect(container.querySelector('[contenteditable="true"]')).toHaveFocus());
      typeAtCaret(" TYPED");
      expectPhotoThenTypingInFirstItem("/two.jpg");
      const markdown = changed.mock.lastCall![0] as string;
      expect(markdown.indexOf("/one.jpg")).toBeLessThan(markdown.indexOf("/two.jpg"));
    });

    it("Camera Escape keeps the caret, and the device-camera photo lands there with typing after it", async () => {
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
      const { container } = renderList();
      fireEvent.pointerDown(screen.getByRole("button", { name: "Camera: take photos" }));
      fireEvent.click(screen.getByRole("button", { name: "Camera: take photos" }));
      await screen.findByText(/Camera is blocked or not available/);
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await waitFor(() => expect(container.querySelector('[contenteditable="true"]')).toHaveFocus());
      lexicalEditor.read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection) && [selection.anchor.getNode().getTextContent(), selection.anchor.offset]).toEqual(["Left channel has hum", 20]);
      });
      fireEvent.click(screen.getByRole("button", { name: "Camera: take photos" }));
      vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
      fireEvent.click(await screen.findByRole("button", { name: "Use device camera" }));
      fireEvent.change(container.querySelector('input[capture="environment"]')!, { target: { files: [photos[0]] } });
      await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/one.jpg")));
      await waitFor(() => expect(container.querySelector('[contenteditable="true"]')).toHaveFocus());
      typeAtCaret(" TYPED");
      expectPhotoThenTypingInFirstItem("/one.jpg");
    });

    it("paste inserts at the caret and typing continues after the photo", async () => {
      const { container } = renderList();
      const editable = container.querySelector('[contenteditable="true"]')!;
      fireEvent(editable, createEvent.paste(editable, { clipboardData: { items: [{ kind: "file", type: "image/jpeg", getAsFile: () => photos[0] }] } }));
      await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/one.jpg")));
      typeAtCaret(" TYPED");
      expectPhotoThenTypingInFirstItem("/one.jpg");
    });

    it("drop inserts at the drop point and typing continues after the photo", async () => {
      const { container } = renderList();
      const editable = container.querySelector('[contenteditable="true"]')!;
      const text = editable.querySelector("li span[data-lexical-text]")!.firstChild!;
      const range = document.createRange();
      range.setStart(text, 20);
      range.collapse(true);
      Object.defineProperty(document, "caretRangeFromPoint", { configurable: true, value: vi.fn(() => range) });
      select(0);
      fireEvent.drop(editable, { dataTransfer: { files: [photos[0]], items: [] }, clientX: 5, clientY: 5 });
      await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expect.stringContaining("/one.jpg")));
      typeAtCaret(" TYPED");
      expectPhotoThenTypingInFirstItem("/one.jpg");
    });
  });
});
