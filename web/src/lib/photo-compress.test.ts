import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compressPhotoForUpload, fitWithinMaxEdge, PHOTO_COMPRESS_QUALITY } from "@/lib/photo-compress";

type FakeCtx = { fillStyle: string; fillRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> };

let ctx: FakeCtx | null;
let toBlobResult: Blob | null;
let toBlobSpy: ReturnType<typeof vi.fn>;
let canvasSizes: Array<{ width: number; height: number }>;
let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;

function photo(name = "IMG_0001.HEIC", type = "image/jpeg", bytes = 4_000_000) {
  return new File([new Uint8Array(bytes)], name, { type });
}

function stubBitmap(width: number, height: number) {
  const close = vi.fn();
  const createImageBitmap = vi.fn(async () => ({ width, height, close }));
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  return { createImageBitmap, close };
}

/** <img> stand-in: fires load (with a size) or error as soon as src is set. */
function stubImage(result: { width: number; height: number } | "error") {
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    width = 0;
    height = 0;
    set src(_value: string) {
      queueMicrotask(() => {
        if (result === "error") {
          this.onerror?.();
        } else {
          this.naturalWidth = result.width;
          this.naturalHeight = result.height;
          this.onload?.();
        }
      });
    }
  }
  vi.stubGlobal("Image", FakeImage);
}

beforeEach(() => {
  ctx = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
  toBlobResult = new Blob([new Uint8Array(500_000)], { type: "image/jpeg" });
  canvasSizes = [];
  toBlobSpy = vi.fn(function (this: HTMLCanvasElement, cb: BlobCallback) {
    canvasSizes.push({ width: this.width, height: this.height });
    cb(toBlobResult);
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(toBlobSpy as never);
  createObjectURL = vi.fn(() => "blob:fake-1");
  revokeObjectURL = vi.fn();
  // jsdom has no object URLs; each test file runs in its own environment.
  Object.assign(URL, { createObjectURL, revokeObjectURL });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fitWithinMaxEdge", () => {
  it("caps the long edge and keeps the aspect ratio", () => {
    expect(fitWithinMaxEdge(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithinMaxEdge(3024, 4032)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithinMaxEdge(1600, 1200)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithinMaxEdge(2048, 100)).toEqual({ width: 2048, height: 100 });
  });
});

describe("compressPhotoForUpload", () => {
  it("downscales a landscape photo to 2048 px on the long edge and re-encodes as JPEG 0.85", async () => {
    const { createImageBitmap, close } = stubBitmap(4032, 3024);
    const out = await compressPhotoForUpload(photo("IMG_0001.HEIC", "image/heic"));

    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(File), { imageOrientation: "from-image" });
    expect(canvasSizes).toEqual([{ width: 2048, height: 1536 }]);
    expect(ctx!.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2048, 1536);
    expect(toBlobSpy).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.85);
    expect(PHOTO_COMPRESS_QUALITY).toBe(0.85);
    expect(out.type).toBe("image/jpeg");
    expect(out.name).toBe("IMG_0001.jpg");
    expect(out.size).toBe(500_000);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("downscales a portrait photo keeping the aspect ratio", async () => {
    stubBitmap(3000, 6000);
    await compressPhotoForUpload(photo());
    expect(canvasSizes).toEqual([{ width: 1024, height: 2048 }]);
  });

  it("never upscales a photo that already fits, but still re-encodes it (strips metadata)", async () => {
    stubBitmap(1200, 900);
    const out = await compressPhotoForUpload(photo("small.png", "image/png"));
    expect(canvasSizes).toEqual([{ width: 1200, height: 900 }]);
    expect(out.name).toBe("small.jpg");
    expect(out.type).toBe("image/jpeg");
  });

  it("paints a white background before drawing so transparency doesn't turn black", async () => {
    stubBitmap(800, 600);
    await compressPhotoForUpload(photo("logo.png", "image/png"));
    expect(ctx!.fillStyle).toBe("#ffffff");
    expect(ctx!.fillRect).toHaveBeenCalledWith(0, 0, 800, 600);
    expect(ctx!.fillRect.mock.invocationCallOrder[0]).toBeLessThan(ctx!.drawImage.mock.invocationCallOrder[0]);
  });

  it("falls back to an <img> when createImageBitmap is unavailable and revokes its object URL", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    stubImage({ width: 5000, height: 2500 });
    const out = await compressPhotoForUpload(photo());
    expect(canvasSizes).toEqual([{ width: 2048, height: 1024 }]);
    expect(out.type).toBe("image/jpeg");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-1");
  });

  it("returns the original file when the photo can't be decoded", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => Promise.reject(new Error("unsupported"))));
    stubImage("error");
    const original = photo("IMG_0002.HEIC", "image/heic");
    const out = await compressPhotoForUpload(original);
    expect(out).toBe(original);
    expect(toBlobSpy).not.toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-1");
  });

  it("returns the original file when toBlob gives null", async () => {
    const { close } = stubBitmap(4032, 3024);
    toBlobResult = null;
    const original = photo();
    expect(await compressPhotoForUpload(original)).toBe(original);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("returns the original file when there is no 2D canvas context", async () => {
    stubBitmap(4032, 3024);
    ctx = null;
    const original = photo();
    expect(await compressPhotoForUpload(original)).toBe(original);
  });

  it("leaves SVG and non-image files alone", async () => {
    const { createImageBitmap } = stubBitmap(100, 100);
    const svg = photo("a.svg", "image/svg+xml", 10);
    const pdf = photo("a.pdf", "application/pdf", 10);
    expect(await compressPhotoForUpload(svg)).toBe(svg);
    expect(await compressPhotoForUpload(pdf)).toBe(pdf);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });
});
