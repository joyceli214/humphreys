import { describe, expect, it, vi } from "vitest";
import { compressPhotoForUpload } from "./photo-compress";
import { photoUploadFailureSummary, uploadEditorPhotos } from "./editor-photo-upload";

vi.mock("./photo-compress", () => ({ compressPhotoForUpload: vi.fn(async (file: File) => file) }));
const photos = ["one.jpg", "two.jpg", "three.jpg"].map((name) => new File([name], name, { type: "image/jpeg" }));

describe("editor photo upload queue", () => {
  it("compresses and uploads sequentially, reports progress, and preserves successes and failures in order", async () => {
    const calls: string[] = [];
    let active = 0;
    const upload = vi.fn(async (file: File) => {
      expect(active++).toBe(0);
      calls.push(file.name);
      await Promise.resolve();
      active--;
      if (file === photos[1]) throw new Error("Photo is too large");
      return `/uploads/${file.name}`;
    });
    const progress = vi.fn();
    const result = await uploadEditorPhotos(photos, upload, progress);
    expect(calls).toEqual(photos.map((file) => file.name));
    expect(compressPhotoForUpload).toHaveBeenCalledWith(photos[0]);
    expect(progress.mock.calls).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(result.uploaded.map((photo) => photo.file)).toEqual([photos[0], photos[2]]);
    expect(result.failed).toEqual([{ file: photos[1], message: "Photo is too large" }]);
    expect(photoUploadFailureSummary(result.uploaded.length, result.failed.length)).toBe("2 added. 1 photo did not upload.");
    upload.mockClear();
    upload.mockResolvedValue("/uploads/retry.jpg");
    const retry = await uploadEditorPhotos(result.failed.map(({ file }) => file), upload);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(photos[1]);
    expect(retry.uploaded[0].file).toBe(photos[1]);
  });

  it("uploads the compressed file and counts compression errors as failures", async () => {
    const compressed = new File(["small"], "compressed.jpg", { type: "image/jpeg" });
    vi.mocked(compressPhotoForUpload).mockResolvedValueOnce(compressed).mockRejectedValueOnce(new Error("Cannot decode"));
    const upload = vi.fn().mockResolvedValue("/small.jpg");
    const result = await uploadEditorPhotos(photos.slice(0, 2), upload);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(compressed);
    expect(result.failed).toEqual([{ file: photos[1], message: "Cannot decode" }]);
  });

  it("uses singular/plural failure messages and omits the added count when none succeed", () => {
    expect(photoUploadFailureSummary(0, 1)).toBe("1 photo did not upload.");
    expect(photoUploadFailureSummary(0, 2)).toBe("2 photos did not upload.");
    expect(photoUploadFailureSummary(1, 2)).toBe("1 added. 2 photos did not upload.");
  });
});
