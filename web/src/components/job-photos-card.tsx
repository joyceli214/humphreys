import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ChevronLeft, ChevronRight, ImagePlus, Loader2, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { apiClient } from "@/lib/api/client";
import type { EmailPhoto } from "@/lib/email-photos";
import { compressPhotoForUpload } from "@/lib/photo-compress";
import { markdownImageUploadHandler } from "@/components/work-notes-editor-config";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

type Props = {
  referenceId: number;
  /** Can list the job's photos (GET /email-photos needs work_orders_sensitive:read). */
  canView: boolean;
  /** Can save new photos (they are stored as a new repair log). */
  canAdd: boolean;
  /** Changes whenever repair logs / work notes change, so the gallery reloads. */
  refreshKey: string;
  /** Called after a photo log was created, to reload the repair logs. */
  onPhotosSaved?: () => Promise<void> | void;
};

/** Upload is limited to this many photos per pick (keeps one log readable). */
export const JOB_PHOTO_MAX_PER_PICK = 10;

/** "Take photo" collects up to this many shots in a local tray before saving. */
export const JOB_PHOTO_TRAY_MAX = 5;

/**
 * A camera shot waiting in the tray. `uploadedUrl` is set once its upload
 * succeeded, so a retry only uploads what is still missing and never duplicates.
 */
type TrayItem = {
  id: number;
  file: File;
  previewUrl: string;
  uploadedUrl?: string;
  status: "pending" | "uploading" | "uploaded" | "failed";
  error?: string;
};

function errorMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

function photoCount(n: number) {
  return `${n} photo${n === 1 ? "" : "s"}`;
}

function isImageFile(file: File) {
  return file.type === "" || file.type.startsWith("image/");
}

function todayISODate() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Markdown for the auto-created photo repair log. */
export function photoLogMarkdown(urls: string[]) {
  const lines = ["**Photos**", ""];
  urls.forEach((url, index) => {
    lines.push(`![Photo ${index + 1}](${url})`, "");
  });
  return lines.join("\n").trim();
}

/**
 * Job photo strip (Option A "soft library"): lists every photo stored in the
 * job's Problem / Work done / Repair log text via the email-photos API, with a
 * zoomable lightbox. "Take photo" opens the device camera on phones; each shot
 * is compressed and kept in a local tray (up to JOB_PHOTO_TRAY_MAX) until
 * "Save N photos" uploads them all as one new dated repair log. "Add photos"
 * (gallery) compresses and uploads the picked photos straight away as one log.
 */
export function JobPhotosCard({ referenceId, canView, canAdd, refreshKey, onPhotosSaved }: Props) {
  const [photos, setPhotos] = useState<EmailPhoto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [compressing, setCompressing] = useState(false);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [tray, setTray] = useState<TrayItem[]>([]);
  const [traySaving, setTraySaving] = useState(false);
  const [trayError, setTrayError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const requestRef = useRef(0);
  const trayIdRef = useRef(0);
  const trayRef = useRef<TrayItem[]>([]);
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    trayRef.current = tray;
  }, [tray]);

  // Free the thumbnail object URLs if the page goes away with photos in the tray.
  useEffect(
    () => () => {
      for (const item of trayRef.current) URL.revokeObjectURL(item.previewUrl);
    },
    []
  );

  const load = useCallback(async () => {
    if (!canView) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError("");
    try {
      const res = await apiClient.listWorkOrderEmailPhotos(referenceId, { light: true });
      if (requestId !== requestRef.current) return;
      setPhotos(res.items ?? []);
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setPhotos([]);
      setError(err instanceof Error ? `Couldn't load photos: ${err.message}` : "Couldn't load photos.");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [canView, referenceId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const busy = compressing || uploading !== null || traySaving;
  const trayFull = tray.length >= JOB_PHOTO_TRAY_MAX;

  const compressAll = async (files: File[]) => {
    setCompressing(true);
    try {
      const out: File[] = [];
      // One at a time: decoding several 12 MP photos at once can exhaust phone memory.
      for (const file of files) out.push(await compressPhotoForUpload(file));
      return out;
    } finally {
      setCompressing(false);
    }
  };

  const refreshAfterSave = async () => {
    await onPhotosSaved?.();
    await load();
  };

  /** Gallery "Add photos": compress, upload straight away, save as one repair log. */
  const handleLibraryFiles = async (fileList: FileList | null) => {
    const picked = Array.from(fileList ?? []).filter(isImageFile);
    if (picked.length === 0) return;
    if (picked.length > JOB_PHOTO_MAX_PER_PICK) {
      setUploadError(`Pick up to ${JOB_PHOTO_MAX_PER_PICK} photos at a time.`);
      return;
    }
    setUploadError("");
    const files = await compressAll(picked);
    const urls: string[] = [];
    const failures: string[] = [];
    for (const [index, file] of files.entries()) {
      setUploading({ done: index + 1, total: files.length });
      try {
        urls.push(await markdownImageUploadHandler(file));
      } catch (err) {
        failures.push(errorMessage(err, `Couldn't upload ${file.name}`));
      }
    }
    try {
      if (urls.length > 0) {
        try {
          await apiClient.createRepairLog(referenceId, { repair_date: todayISODate(), hours_used: 0, details: photoLogMarkdown(urls) });
        } catch (err) {
          // The log wasn't saved: drop the temporary uploads so nothing is orphaned.
          for (const url of urls) void apiClient.deleteMarkdownImage(url).catch(() => {});
          throw err;
        }
        await refreshAfterSave();
      }
      if (failures.length > 0) setUploadError(failures.join(" "));
    } catch (err) {
      setUploadError(err instanceof Error ? `Couldn't save photos: ${err.message}` : "Couldn't save photos.");
    } finally {
      setUploading(null);
    }
  };

  /** "Take photo": compress each shot and add it to the tray (no upload yet). */
  const handleCameraFiles = async (fileList: FileList | null) => {
    const picked = Array.from(fileList ?? []).filter(isImageFile);
    if (picked.length === 0) return;
    const room = JOB_PHOTO_TRAY_MAX - tray.length;
    if (room <= 0) {
      setUploadError(`${JOB_PHOTO_TRAY_MAX}/${JOB_PHOTO_TRAY_MAX} full — save first`);
      return;
    }
    setUploadError(picked.length > room ? `Only ${photoCount(room)} fit in the tray. Save first to take more.` : "");
    const files = await compressAll(picked.slice(0, room));
    const added: TrayItem[] = files.map((file) => ({
      id: ++trayIdRef.current,
      file,
      previewUrl: URL.createObjectURL(file),
      status: "pending"
    }));
    setTray((prev) => [...prev, ...added]);
  };

  const patchTrayItem = (id: number, patch: Partial<TrayItem>) => {
    setTray((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  /** Best effort: drop a temp upload that will never be referenced by a log. */
  const discardUpload = (item: TrayItem) => {
    if (item.uploadedUrl) void apiClient.deleteMarkdownImage(item.uploadedUrl).catch(() => {});
  };

  const removeTrayItem = (id: number) => {
    const item = tray.find((entry) => entry.id === id);
    if (!item) return;
    URL.revokeObjectURL(item.previewUrl);
    discardUpload(item);
    const next = tray.filter((entry) => entry.id !== id);
    setTray(next);
    if (!next.some((entry) => entry.status === "failed")) setTrayError("");
  };

  const discardTray = () => {
    for (const item of tray) {
      URL.revokeObjectURL(item.previewUrl);
      discardUpload(item);
    }
    setTray([]);
    setTrayError("");
    setConfirmDiscard(false);
  };

  /**
   * Uploads every tray photo that has no URL yet, then saves ONE repair log with
   * all of them. Uploaded URLs stay on their tray items, so after a failure the
   * same button (Retry) only uploads what is missing, or only re-saves the log.
   */
  const saveTray = async () => {
    const items = tray;
    if (items.length === 0 || busy) return;
    setTraySaving(true);
    setTrayError("");
    const urls = new Map<number, string>();
    for (const item of items) if (item.uploadedUrl) urls.set(item.id, item.uploadedUrl);
    const pending = items.filter((item) => !item.uploadedUrl);
    const failures: string[] = [];
    try {
      for (const [index, item] of pending.entries()) {
        setUploading({ done: index + 1, total: pending.length });
        patchTrayItem(item.id, { status: "uploading", error: undefined });
        try {
          const url = await markdownImageUploadHandler(item.file);
          urls.set(item.id, url);
          patchTrayItem(item.id, { status: "uploaded", uploadedUrl: url });
        } catch (err) {
          const message = errorMessage(err, `Couldn't upload ${item.file.name}.`);
          failures.push(message);
          patchTrayItem(item.id, { status: "failed", error: message });
        }
      }
      setUploading(null);
      if (failures.length > 0) {
        const reasons = Array.from(new Set(failures)).join(" ");
        setTrayError(`${photoCount(failures.length)} couldn't upload. ${reasons}`.trim());
        return;
      }
      try {
        await apiClient.createRepairLog(referenceId, {
          repair_date: todayISODate(),
          hours_used: 0,
          details: photoLogMarkdown(items.map((item) => urls.get(item.id) ?? ""))
        });
      } catch (err) {
        // Keep the tray (and its uploaded URLs) so Retry only re-saves the log.
        setTrayError(`Couldn't save photos: ${errorMessage(err, "unknown error")}`);
        return;
      }
      for (const item of items) URL.revokeObjectURL(item.previewUrl);
      setTray([]);
      try {
        await refreshAfterSave();
      } catch (err) {
        setUploadError(`Photos saved, but the page couldn't refresh: ${errorMessage(err, "unknown error")}`);
      }
    } finally {
      setUploading(null);
      setTraySaving(false);
    }
  };

  if (!canView && !canAdd) return null;

  const items = photos ?? [];
  const current = openIndex !== null ? items[openIndex] ?? null : null;
  const step = (delta: number) => {
    if (openIndex === null || items.length === 0) return;
    setZoomed(false);
    setOpenIndex((openIndex + delta + items.length) % items.length);
  };

  return (
    <section aria-label="Job photos" className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          Job photos{canView && photos ? ` (${items.length})` : ""}
        </h3>
        {canAdd && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              data-testid="job-photo-camera-input"
              onChange={(event) => {
                void handleCameraFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <input
              ref={libraryRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              data-testid="job-photo-library-input"
              onChange={(event) => {
                void handleLibraryFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <Button size="sm" className="h-10 md:h-8" onClick={() => cameraRef.current?.click()} disabled={busy || trayFull}>
              <Camera className="mr-1.5 h-4 w-4" />
              Take photo
            </Button>
            <Button size="sm" variant="outline" className="h-10 md:h-8" onClick={() => libraryRef.current?.click()} disabled={busy}>
              <ImagePlus className="mr-1.5 h-4 w-4" />
              Add photos
            </Button>
          </div>
        )}
      </div>

      {canAdd && tray.length > 0 && (
        <div role="group" aria-label="Unsaved photos" className="space-y-2 rounded-md border border-border bg-white p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap items-center gap-x-2 text-xs">
              <span className="font-medium">Unsaved photos</span>
              <span className="tabular-nums text-muted-foreground" data-testid="job-photo-tray-count">
                {tray.length} / {JOB_PHOTO_TRAY_MAX}
              </span>
              {trayFull && <span className="font-medium text-destructive">{JOB_PHOTO_TRAY_MAX}/{JOB_PHOTO_TRAY_MAX} full — save first</span>}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="h-10 md:h-8" onClick={() => setConfirmDiscard(true)} disabled={busy}>
                Cancel all
              </Button>
              <Button size="sm" className="h-10 md:h-8" onClick={() => void saveTray()} disabled={busy}>
                Save {photoCount(tray.length)}
              </Button>
            </div>
          </div>
          <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Unsaved photo tray">
            {tray.map((item, index) => (
              <li key={item.id} className="relative shrink-0">
                <span
                  className={cn(
                    "relative block aspect-[4/3] w-24 overflow-hidden rounded-md border bg-muted",
                    item.status === "failed" ? "border-destructive" : "border-border"
                  )}
                >
                  <img src={item.previewUrl} alt={`Unsaved photo ${index + 1}`} className="absolute inset-0 h-full w-full object-cover" />
                  {item.status === "uploading" && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                      <Loader2 className="h-4 w-4 animate-spin text-white" />
                    </span>
                  )}
                  {item.status === "failed" && (
                    <span className="absolute inset-x-0 bottom-0 bg-destructive px-1 py-0.5 text-center text-[11px] font-medium text-white" title={item.error}>
                      Upload failed
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="absolute right-0.5 top-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 md:h-6 md:w-6"
                  aria-label={`Remove unsaved photo ${index + 1}`}
                  onClick={() => removeTrayItem(item.id)}
                  disabled={busy}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          {trayError && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-xs text-destructive">
                {trayError}
              </p>
              <Button size="sm" variant="outline" className="h-10 md:h-8" onClick={() => void saveTray()} disabled={busy}>
                <RotateCw className="mr-1.5 h-4 w-4" />
                Retry
              </Button>
            </div>
          )}
        </div>
      )}

      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Discard {tray.length} unsaved photo{tray.length === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>These photos haven&apos;t been saved to the job and will be removed from this device.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={discardTray}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {compressing && (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Compressing...
        </p>
      )}
      {uploading && (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Uploading {uploading.done}/{uploading.total}...
        </p>
      )}
      {uploadError && <p className="text-xs text-destructive">{uploadError}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}

      {canView ? (
        loading && photos === null ? (
          <p className="text-xs text-muted-foreground">Loading photos...</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No photos on this job yet.{canAdd ? " Take or add a photo; it is saved as a repair log." : ""}
          </p>
        ) : (
          <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Job photo strip">
            {items.map((photo, index) => (
              <li key={photo.id} className="shrink-0">
                <button
                  type="button"
                  className="block w-28 overflow-hidden rounded-md border border-border bg-white text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  aria-label={`Open photo ${index + 1} from ${photo.source}`}
                  onClick={() => {
                    setZoomed(false);
                    setOpenIndex(index);
                  }}
                >
                  <span className="relative block aspect-[4/3] w-full bg-muted">
                    <img src={photo.url} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                  </span>
                  <span className="block truncate px-1.5 py-1 text-[11px] text-muted-foreground">{photo.source}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <p className="text-xs text-muted-foreground">Photos you add are saved to this job&apos;s repair logs.</p>
      )}

      <Dialog open={current !== null} onOpenChange={(open) => !open && setOpenIndex(null)}>
        <DialogContent className="flex max-h-[95vh] w-[95vw] max-w-5xl flex-col gap-2 p-3">
          {current && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <DialogTitle className="truncate text-sm font-semibold">
                    Photo {(openIndex ?? 0) + 1} of {items.length} · {current.source}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground">
                    {current.width > 0 ? `${current.width}×${current.height}` : current.name}
                  </DialogDescription>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button size="sm" variant="outline" aria-label={zoomed ? "Fit photo" : "Zoom photo"} onClick={() => setZoomed((value) => !value)}>
                    {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={current.url} target="_blank" rel="noreferrer">
                      Open original
                    </a>
                  </Button>
                  <Button size="sm" variant="outline" aria-label="Close photo" onClick={() => setOpenIndex(null)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className={cn("relative min-h-0 flex-1 rounded bg-black/90", zoomed ? "overflow-auto" : "flex items-center justify-center overflow-hidden")}>
                <img
                  src={current.url}
                  alt={`Photo ${(openIndex ?? 0) + 1} from ${current.source}`}
                  className={cn(zoomed ? "max-w-none cursor-zoom-out" : "max-h-[75vh] max-w-full cursor-zoom-in object-contain")}
                  onClick={() => setZoomed((value) => !value)}
                />
              </div>
              {items.length > 1 && (
                <div className="flex justify-between">
                  <Button size="sm" variant="outline" onClick={() => step(-1)} aria-label="Previous photo">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => step(1)} aria-label="Next photo">
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
