import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { activeEditor$, addComposerChild$, Button as ToolbarButton, realmPlugin, useCellValue } from "@mdxeditor/editor";
import { $getSelection, type LexicalEditor } from "lexical";
import { Camera, Image as ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EditorCameraDialog } from "@/components/editor-camera-dialog";
import { focusPhotoBookmark, insertEditorPhotos, photoBookmarkAtPoint, type PhotoBookmark } from "@/lib/editor-photo-selection";
import { photoUploadFailureSummary, uploadEditorPhotos, type FailedEditorPhoto } from "@/lib/editor-photo-upload";

type PhotoControls = {
  bindEditor: (editor: LexicalEditor) => () => void;
  saveSelection: () => void;
  openCamera: () => void;
  openGallery: () => void;
  busy: boolean;
};
const PhotoContext = createContext<PhotoControls | null>(null);
type PhotoStatus = { current: number; total: number } | { added: number; failed: FailedEditorPhoto[]; bookmark: PhotoBookmark };

function imageFiles(transfer: DataTransfer | null) {
  if (!transfer) return [];
  const files = Array.from(transfer.files ?? []);
  if (!files.length) {
    for (const item of Array.from(transfer.items ?? [])) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
  }
  return files.filter((file) => file.type.startsWith("image/") || (!file.type && /\.(jpe?g|png|gif|heic|heif|webp|avif|svg)$/i.test(file.name)));
}

/** Word/Excel copies carry a PNG rendering beside the text; that paste is text, not a photo. */
function isTextPaste(data: DataTransfer | null) {
  const read = (type: string) => { try { return data?.getData?.(type) ?? ""; } catch { return ""; } };
  return read("text/plain").trim() !== "" && !/<img[\s>]/i.test(read("text/html"));
}

export function EditorPhotoProvider({ children, upload }: { children: ReactNode; upload: (file: File) => Promise<string> }) {
  const editorRef = useRef<LexicalEditor | null>(null);
  const lastSelectionRef = useRef<PhotoBookmark | null>(null);
  const pendingRef = useRef<PhotoBookmark | null>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const deviceRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef(Promise.resolve());
  const aliveRef = useRef(true);
  const activeUploadsRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [status, setStatus] = useState<PhotoStatus | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const bookmark = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return null;
    let selection: PhotoBookmark["selection"] = null;
    editor.getEditorState().read(() => { selection = $getSelection()?.clone() ?? null; });
    return { editor, selection: selection ?? (lastSelectionRef.current?.editor === editor ? lastSelectionRef.current.selection?.clone() ?? null : null) };
  }, []);
  const saveSelection = useCallback(() => { pendingRef.current = bookmark(); }, [bookmark]);

  const enqueue = useCallback((files: File[], position: PhotoBookmark | null, added = 0) => {
    if (!files.length || !position) return;
    activeUploadsRef.current += 1;
    setBusy(true);
    // Paste/drop can arrive while another batch uploads. Serialize whole batches as well as files.
    queueRef.current = queueRef.current.then(async () => {
      if (!aliveRef.current || !position.editor.getRootElement()?.isConnected) return;
      const result = await uploadEditorPhotos(files, upload, (current, total) => {
        if (aliveRef.current) setStatus({ current, total });
      });
      if (!aliveRef.current || !position.editor.getRootElement()?.isConnected) return;
      const after = insertEditorPhotos(position, result.uploaded);
      pendingRef.current = after;
      setStatus(result.failed.length ? { added: added + result.uploaded.length, failed: result.failed, bookmark: after } : null);
    }).finally(() => {
      activeUploadsRef.current -= 1;
      if (aliveRef.current) setBusy(activeUploadsRef.current > 0);
    });
  }, [upload]);

  const bindEditor = useCallback((editor: LexicalEditor) => {
    editorRef.current = editor;
    const remember = () => editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (selection) lastSelectionRef.current = { editor, selection: selection.clone() };
    });
    const unregisterUpdate = editor.registerUpdateListener(remember);
    let detach = () => {};
    const unregisterRoot = editor.registerRootListener((root) => {
      detach();
      if (!root) return;
      const paste = (event: ClipboardEvent) => {
        const files = imageFiles(event.clipboardData);
        if (!files.length || isTextPaste(event.clipboardData)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        enqueue(files, bookmark());
      };
      const drop = (event: DragEvent) => {
        const files = imageFiles(event.dataTransfer);
        if (!files.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        enqueue(files, photoBookmarkAtPoint(editor, event.clientX, event.clientY));
      };
      const dragover = (event: DragEvent) => {
        if (imageFiles(event.dataTransfer).length || Array.from(event.dataTransfer?.items ?? []).some((item) => item.type.startsWith("image/"))) event.preventDefault();
      };
      root.addEventListener("paste", paste, true);
      root.addEventListener("drop", drop, true);
      root.addEventListener("dragover", dragover, true);
      detach = () => {
        root.removeEventListener("paste", paste, true);
        root.removeEventListener("drop", drop, true);
        root.removeEventListener("dragover", dragover, true);
      };
    });
    return () => {
      unregisterUpdate();
      unregisterRoot();
      detach();
      if (editorRef.current === editor) editorRef.current = null;
    };
  }, [bookmark, enqueue]);

  const openPicker = (input: HTMLInputElement | null) => {
    if (!input) return;
    input.value = "";
    input.click();
  };
  const openGallery = useCallback(() => {
    if (!pendingRef.current) saveSelection();
    openPicker(galleryRef.current);
  }, [saveSelection]);
  const openCamera = useCallback(() => {
    if (!pendingRef.current) saveSelection();
    setCameraOpen(true);
  }, [saveSelection]);
  const controls = useMemo(() => ({ bindEditor, saveSelection, openCamera, openGallery, busy }), [bindEditor, saveSelection, openCamera, openGallery, busy]);
  const chooseFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setCameraOpen(false);
    enqueue(files, pendingRef.current ?? bookmark());
  };
  const restoreFocus = useCallback(() => focusPhotoBookmark(pendingRef.current), []);
  useEffect(() => {
    const inputs = [galleryRef.current, deviceRef.current];
    const cancel = () => { if (!cameraOpen) restoreFocus(); };
    inputs.forEach((input) => input?.addEventListener("cancel", cancel));
    return () => inputs.forEach((input) => input?.removeEventListener("cancel", cancel));
  }, [cameraOpen, restoreFocus]);

  return <PhotoContext.Provider value={controls}>
    {children}
    <input ref={galleryRef} type="file" accept="image/*" multiple hidden aria-label="Choose photos" onChange={chooseFiles} />
    <input ref={deviceRef} type="file" accept="image/*" capture="environment" hidden aria-label="Use device camera" onChange={chooseFiles} />
    {cameraOpen && <EditorCameraDialog onClose={() => setCameraOpen(false)} onRestoreFocus={restoreFocus}
      onGallery={() => openPicker(galleryRef.current)} onDeviceCamera={() => openPicker(deviceRef.current)}
      onInsert={(files) => { setCameraOpen(false); enqueue(files, pendingRef.current); }} />}
    {status && <div role="status" className={"flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm " + ("failed" in status ? "border-red-200 bg-red-50 text-red-800" : "border-border bg-white")}
      title={"failed" in status ? status.failed.map(({ file, message }) => `${file.name}: ${message}`).join("\n") : undefined}>
      {"current" in status ? <>
        <span>Uploading {status.current} of {status.total}…</span>
        <div role="progressbar" aria-label="Photo upload progress" aria-valuemin={0} aria-valuemax={status.total} aria-valuenow={status.current - 1} className="h-2 min-w-20 flex-1 overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${((status.current - 1) / status.total) * 100}%` }} />
        </div>
      </> : <>
        <span>{photoUploadFailureSummary(status.added, status.failed.length)}</span>
        <Button type="button" variant="outline" className="h-11 lg:h-8" disabled={busy} onClick={() => enqueue(status.failed.map(({ file }) => file), status.bookmark, status.added)}>Try again</Button>
        <Button type="button" variant="ghost" className="h-11 lg:h-8" onClick={() => setStatus(null)}>Cancel</Button>
      </>}
    </div>}
  </PhotoContext.Provider>;
}

function EditorPhotoBridge() {
  const controls = useContext(PhotoContext);
  const editor = useCellValue(activeEditor$);
  const bindEditor = controls?.bindEditor;
  useEffect(() => {
    if (editor && bindEditor) return bindEditor(editor);
  }, [editor, bindEditor]);
  return null;
}

export const editorPhotosPlugin = realmPlugin({ init: (realm) => { realm.pub(addComposerChild$, EditorPhotoBridge); } });

export function EditorPhotoButtons() {
  const controls = useContext(PhotoContext);
  return <>
    <ToolbarButton type="button" tabIndex={0} className="editor-photo-button" aria-label="Camera: take photos" title="Camera: take photos" disabled={controls?.busy}
      onPointerDown={controls?.saveSelection} onMouseDown={(event) => { controls?.saveSelection(); event.preventDefault(); }}
      onClick={() => { controls?.saveSelection(); controls?.openCamera(); }}>
      <Camera className="h-4 w-4" aria-hidden="true" /><span>Camera</span>
    </ToolbarButton>
    <ToolbarButton type="button" tabIndex={0} className="editor-photo-button" aria-label="Gallery: choose photos" title="Gallery: choose photos" disabled={controls?.busy}
      onPointerDown={controls?.saveSelection} onMouseDown={(event) => { controls?.saveSelection(); event.preventDefault(); }}
      onClick={() => { controls?.saveSelection(); controls?.openGallery(); }}>
      <ImageIcon className="h-4 w-4" aria-hidden="true" /><span>Gallery</span>
    </ToolbarButton>
  </>;
}
