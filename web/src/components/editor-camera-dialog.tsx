import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

type EditorCameraDialogProps = {
  onClose: () => void;
  onInsert: (files: File[]) => void;
  onGallery: () => void;
  onDeviceCamera: () => void;
  onRestoreFocus: () => void;
};
type Capture = { file: File; url: string };

export function EditorCameraDialog({ onClose, onInsert, onGallery, onDeviceCamera, onRestoreFocus }: EditorCameraDialogProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shutterRef = useRef<HTMLButtonElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const capturesRef = useRef<Capture[]>([]);
  const mountedRef = useRef(false);
  const capturingRef = useRef(false);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [state, setState] = useState<"starting" | "live" | "unavailable">("starting");
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState("");

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  useEffect(() => {
    let disposed = false;
    mountedRef.current = true;
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable");
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (disposed) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch {
        if (!disposed) {
          stopCamera();
          setState("unavailable");
        }
      }
    };
    void start();
    return () => {
      disposed = true;
      mountedRef.current = false;
      stopCamera();
      capturesRef.current.forEach(({ url }) => URL.revokeObjectURL(url));
      capturesRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (state === "live") shutterRef.current?.focus();
    else messageRef.current?.focus();
  }, [state]);

  const updateCaptures = (next: Capture[]) => {
    capturesRef.current = next;
    setCaptures(next);
  };
  const close = () => { stopCamera(); onClose(); };
  const capture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || capturingRef.current || state !== "live") return;
    capturingRef.current = true;
    setCapturing(true);
    setError("");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Couldn't take a photo. Please try again.");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!mountedRef.current) return;
      if (!blob) throw new Error("Couldn't take a photo. Please try again.");
      const file = new File([blob], `camera-${Date.now()}-${capturesRef.current.length + 1}.jpg`, { type: "image/jpeg" });
      updateCaptures([...capturesRef.current, { file, url: URL.createObjectURL(file) }]);
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "Couldn't take a photo. Please try again.");
    } finally {
      capturingRef.current = false;
      if (mountedRef.current) {
        setCapturing(false);
        shutterRef.current?.focus();
      }
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="editor-camera-backdrop" />
        <Dialog.Content className="editor-camera" aria-label="Camera" aria-modal="true" aria-describedby={undefined}
          onOpenAutoFocus={(event) => { event.preventDefault(); messageRef.current?.focus(); }}
          onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
          onPointerDownOutside={(event) => event.preventDefault()}>
          <div className="editor-camera-header">
            <div><Dialog.Title className="text-base font-semibold">Camera</Dialog.Title><span className="text-xs text-slate-300">{state === "live" ? "Live camera" : "Take photos"}</span></div>
            <button type="button" className="editor-camera-icon" aria-label="Close camera" onClick={close}><X className="h-5 w-5" aria-hidden="true" /></button>
          </div>
          <div className="editor-camera-view">
            <video ref={videoRef} playsInline muted autoPlay aria-label="Live camera" hidden={state === "unavailable"}
              onLoadedMetadata={() => { if (videoRef.current?.videoWidth && videoRef.current.videoHeight) setState("live"); }}
              onError={() => { stopCamera(); setState("unavailable"); }} />
            {state === "starting" && <p ref={messageRef} tabIndex={-1} role="status" className="editor-camera-message">Starting camera…</p>}
            {state === "unavailable" && <div className="editor-camera-fallback">
              <p ref={messageRef} tabIndex={-1}>Camera is blocked or not available. You can use your device camera or choose photos from Gallery.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button type="button" className="editor-camera-secondary" onClick={onDeviceCamera}>Use device camera</button>
                <button type="button" className="editor-camera-secondary" onClick={onGallery}>Gallery</button>
              </div>
            </div>}
          </div>
          <div className="editor-camera-tray">
            <div className="editor-camera-strip" aria-label="Captured photos">
              {!captures.length && <p className="editor-camera-empty">No photos yet</p>}
              {captures.map(({ file, url }, index) => <div className="editor-camera-thumbnail" key={url}>
                <img src={url} alt={`Photo ${index + 1}`} />
                <span className="editor-camera-number">{index + 1}</span>
                <button type="button" className="editor-camera-remove" aria-label={`Remove photo ${index + 1}`} onClick={() => {
                  URL.revokeObjectURL(url);
                  updateCaptures(capturesRef.current.filter((item) => item.file !== file));
                  shutterRef.current?.focus();
                }}><span><X className="h-4 w-4" aria-hidden="true" /></span></button>
              </div>)}
            </div>
          </div>
          {error && <p role="alert" className="px-3 text-center text-sm text-red-200">{error}</p>}
          <div className="editor-camera-controls">
            <span />
            <button ref={shutterRef} type="button" className="editor-camera-shutter" aria-label="Take photo" disabled={state !== "live" || capturing} onClick={() => void capture()}><span /></button>
            <button type="button" className="editor-camera-insert" disabled={!captures.length || capturing} onClick={() => {
              stopCamera();
              onInsert(capturesRef.current.map(({ file }) => file));
            }}>Insert ({captures.length})</button>
          </div>
          <p className="editor-camera-note">Tap the round button for each photo. Then tap Insert.</p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
