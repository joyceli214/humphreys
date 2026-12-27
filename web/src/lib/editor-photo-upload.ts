import { compressPhotoForUpload } from "@/lib/photo-compress";

export type UploadedEditorPhoto = { file: File; src: string };
export type FailedEditorPhoto = { file: File; message: string };

/** Each file finishes before the next starts, including compression and errors. */
export async function uploadEditorPhotos(
  files: readonly File[],
  upload: (file: File) => Promise<string>,
  onProgress?: (current: number, total: number) => void
) {
  const uploaded: UploadedEditorPhoto[] = [];
  const failed: FailedEditorPhoto[] = [];
  for (const [index, file] of files.entries()) {
    onProgress?.(index + 1, files.length);
    try {
      const compressed = await compressPhotoForUpload(file);
      uploaded.push({ file, src: await upload(compressed) });
    } catch (error) {
      failed.push({ file, message: error instanceof Error ? error.message : "Couldn't upload this photo." });
    }
  }
  return { uploaded, failed };
}

export function photoUploadFailureSummary(added: number, failed: number) {
  return `${added ? `${added} added. ` : ""}${failed} ${failed === 1 ? "photo" : "photos"} did not upload.`;
}
