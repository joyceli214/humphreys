/**
 * Client-side compression for job photos, done before upload.
 *
 * - Long edge is capped at PHOTO_COMPRESS_MAX_EDGE (aspect ratio kept, never upscaled).
 * - Always re-encoded to JPEG at PHOTO_COMPRESS_QUALITY through a canvas, even when
 *   the photo is already small: the canvas re-encode drops EXIF/GPS metadata, which
 *   matters more than the odd case where the re-encoded JPEG is a little larger.
 * - EXIF orientation is applied while decoding (createImageBitmap "from-image", or an
 *   <img> element, which browsers orient by default), so the pixels are drawn upright.
 * - Never throws: if the browser can't decode the file (e.g. HEIC on most desktop
 *   browsers), has no 2D canvas, or can't encode, the original file is returned and
 *   the normal upload path (size limit, HEIC conversion) takes over.
 */

export const PHOTO_COMPRESS_MAX_EDGE = 2048;
export const PHOTO_COMPRESS_QUALITY = 0.85;

/** Target size with the long edge capped at maxEdge; never upscales. */
export function fitWithinMaxEdge(width: number, height: number, maxEdge = PHOTO_COMPRESS_MAX_EDGE) {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) return { width, height };
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

type DecodedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
};

function loadImageElement(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image"));
    img.src = src;
  });
}

async function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close?.() };
    } catch {
      // Fall through to the <img> decoder (some browsers reject the options bag or the format).
    }
  }
  const objectURL = URL.createObjectURL(file);
  try {
    // <img> applies EXIF orientation by default (CSS image-orientation: from-image),
    // so the natural size is already the upright size: don't rotate again.
    const img = await loadImageElement(objectURL);
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      release: () => URL.revokeObjectURL(objectURL)
    };
  } catch (err) {
    URL.revokeObjectURL(objectURL);
    throw err;
  }
}

function jpegName(name: string) {
  const base = name.replace(/\.[^.]+$/, "") || "photo";
  return `${base}.jpg`;
}

/** Types we leave alone: the upload handler rejects SVG, and GIF may be animated. */
function shouldSkip(file: File) {
  const type = file.type.toLowerCase();
  if (type === "image/svg+xml" || type === "image/gif") return true;
  return type !== "" && !type.startsWith("image/");
}

export async function compressPhotoForUpload(file: File): Promise<File> {
  if (shouldSkip(file)) return file;
  let decoded: DecodedImage;
  try {
    decoded = await decodeImage(file);
  } catch {
    return file;
  }
  try {
    if (!(decoded.width > 0 && decoded.height > 0)) return file;
    const { width, height } = fitWithinMaxEdge(decoded.width, decoded.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // JPEG has no alpha: paint white first so transparent PNG/WebP areas don't turn black.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob(resolve, "image/jpeg", PHOTO_COMPRESS_QUALITY);
      } catch {
        resolve(null);
      }
    });
    if (!blob || blob.size === 0) return file;
    return new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    return file;
  } finally {
    decoded.release();
  }
}
