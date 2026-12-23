import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listWorkOrderEmailPhotos = vi.fn();
const createRepairLog = vi.fn();
const deleteMarkdownImage = vi.fn();
const uploadHandler = vi.fn();

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    listWorkOrderEmailPhotos: (...args: unknown[]) => listWorkOrderEmailPhotos(...args),
    createRepairLog: (...args: unknown[]) => createRepairLog(...args),
    deleteMarkdownImage: (...args: unknown[]) => deleteMarkdownImage(...args)
  }
}));

vi.mock("@/components/work-notes-editor-config", () => ({
  markdownImageUploadHandler: (...args: unknown[]) => uploadHandler(...args)
}));

// The compressor is unit-tested on its own; here it just renames the file so we
// can see that the compressed file (not the original) is what gets uploaded.
const compress = vi.fn((file: File) => Promise.resolve(new File(["c"], `c-${file.name}`, { type: "image/jpeg" })));
vi.mock("@/lib/photo-compress", () => ({
  compressPhotoForUpload: (file: File) => compress(file)
}));

import { JOB_PHOTO_TRAY_MAX, JobPhotosCard, photoLogMarkdown } from "@/components/job-photos-card";

const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();
let objectUrlSeq = 0;
// jsdom has no object URLs.
Object.assign(URL, { createObjectURL, revokeObjectURL });

const tempUrl = (name: string) => `https://storage.example/markdown-temp/${name}`;

function photo(id: string, source: string) {
  return {
    id, url: `https://storage.example/${id}.jpg`, name: `${id}.jpg`, source, original_bytes: 900_000, send_bytes: 300_000,
    original_type: "image/jpeg", width: 1600, height: 1200, supported: true
  };
}

function jpeg(name: string) {
  return new File(["x"], name, { type: "image/jpeg" });
}

beforeEach(() => {
  listWorkOrderEmailPhotos.mockResolvedValue({ items: [photo("a", "Problem"), photo("b", "Repair log Nov 5")], max_photos: 10, max_total_bytes: 15_000_000 });
  deleteMarkdownImage.mockResolvedValue(undefined);
  objectUrlSeq = 0;
  createObjectURL.mockImplementation(() => `blob:preview-${++objectUrlSeq}`);
});

async function renderWithAdd(props: Partial<React.ComponentProps<typeof JobPhotosCard>> = {}) {
  const utils = render(<JobPhotosCard referenceId={42} canView canAdd refreshKey="1" {...props} />);
  await screen.findByRole("button", { name: "Open photo 1 from Problem" });
  return utils;
}

/** Simulates one camera shot and waits until it shows up in the tray. */
async function shoot(name: string) {
  const before = screen.queryAllByRole("img", { name: /^Unsaved photo/ }).length;
  fireEvent.change(screen.getByTestId("job-photo-camera-input"), { target: { files: [jpeg(name)] } });
  await waitFor(() => expect(screen.getAllByRole("img", { name: /^Unsaved photo/ })).toHaveLength(before + 1));
}

function trayCount() {
  return screen.getByTestId("job-photo-tray-count").textContent;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("JobPhotosCard", () => {
  it("lists the job's photos and opens a zoomable lightbox with next/previous", async () => {
    render(<JobPhotosCard referenceId={42} canView canAdd={false} refreshKey="1" />);
    expect(await screen.findByRole("button", { name: "Open photo 1 from Problem" })).toBeInTheDocument();
    // The gallery must use the light listing: the full one decodes every photo on the server.
    expect(listWorkOrderEmailPhotos).toHaveBeenCalledWith(42, { light: true });
    expect(screen.getByText("Job photos (2)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Take photo/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open photo 1 from Problem" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Photo 1 of 2 · Problem/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Zoom photo" }));
    expect(within(dialog).getByRole("button", { name: "Fit photo" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Next photo" }));
    expect(within(dialog).getByText(/Photo 2 of 2 · Repair log Nov 5/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Previous photo" }));
    expect(within(dialog).getByText(/Photo 1 of 2/)).toBeInTheDocument();
  });

  it("reloads when the refresh key changes", async () => {
    const { rerender } = render(<JobPhotosCard referenceId={42} canView canAdd={false} refreshKey="1" />);
    await waitFor(() => expect(listWorkOrderEmailPhotos).toHaveBeenCalledTimes(1));
    rerender(<JobPhotosCard referenceId={42} canView canAdd={false} refreshKey="2" />);
    await waitFor(() => expect(listWorkOrderEmailPhotos).toHaveBeenCalledTimes(2));
  });

  it("Add photos compresses the picked photos, uploads them and saves one photo repair log", async () => {
    uploadHandler.mockImplementation((file: File) => Promise.resolve(tempUrl(file.name)));
    createRepairLog.mockResolvedValue({});
    const onPhotosSaved = vi.fn();
    await renderWithAdd({ onPhotosSaved });

    const camera = screen.getByTestId("job-photo-camera-input");
    expect(camera).toHaveAttribute("capture", "environment");
    expect(camera).toHaveAttribute("accept", "image/*");
    expect(screen.getByTestId("job-photo-library-input")).toHaveAttribute("multiple");
    expect(screen.getByRole("button", { name: /Take photo/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add photos/ })).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("job-photo-library-input"), { target: { files: [jpeg("one.jpg"), jpeg("two.jpg")] } });
    await waitFor(() => expect(createRepairLog).toHaveBeenCalledTimes(1));
    expect(compress).toHaveBeenCalledTimes(2);
    expect(uploadHandler.mock.calls.map(([file]) => (file as File).name)).toEqual(["c-one.jpg", "c-two.jpg"]);
    const [ref, payload] = createRepairLog.mock.calls[0];
    expect(ref).toBe(42);
    expect(payload.hours_used).toBe(0);
    expect(payload.repair_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(payload.details).toBe(photoLogMarkdown([tempUrl("c-one.jpg"), tempUrl("c-two.jpg")]));
    await waitFor(() => expect(onPhotosSaved).toHaveBeenCalled());
    await waitFor(() => expect(listWorkOrderEmailPhotos).toHaveBeenCalledTimes(2));
    // Gallery picks never go through the tray.
    expect(screen.queryByRole("group", { name: "Unsaved photos" })).toBeNull();
  });

  it("removes the temporary gallery uploads when the photo log can't be saved", async () => {
    uploadHandler.mockResolvedValue(tempUrl("one.jpg"));
    createRepairLog.mockRejectedValue(new Error("forbidden"));
    render(<JobPhotosCard referenceId={42} canView={false} canAdd refreshKey="1" />);
    expect(listWorkOrderEmailPhotos).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("job-photo-library-input"), { target: { files: [jpeg("one.jpg")] } });
    expect(await screen.findByText("Couldn't save photos: forbidden")).toBeInTheDocument();
    expect(deleteMarkdownImage).toHaveBeenCalledWith(tempUrl("one.jpg"));
  });

  describe("Take photo tray", () => {
    it("adds compressed camera shots to the tray without uploading, with a counter", async () => {
      await renderWithAdd();
      await shoot("one.jpg");
      expect(compress).toHaveBeenCalledWith(expect.objectContaining({ name: "one.jpg" }));
      expect(screen.getByRole("img", { name: "Unsaved photo 1" })).toHaveAttribute("src", "blob:preview-1");
      expect(trayCount()).toBe(`1 / ${JOB_PHOTO_TRAY_MAX}`);
      expect(screen.getByRole("button", { name: "Save 1 photo" })).toBeInTheDocument();

      await shoot("two.jpg");
      expect(trayCount()).toBe("2 / 5");
      expect(screen.getByRole("button", { name: "Save 2 photos" })).toBeInTheDocument();
      expect(uploadHandler).not.toHaveBeenCalled();
      expect(createRepairLog).not.toHaveBeenCalled();
    });

    it("shows Compressing... while a shot is being processed", async () => {
      let release: () => void = () => {};
      compress.mockImplementationOnce(
        (file: File) => new Promise<File>((resolve) => (release = () => resolve(new File(["c"], `c-${file.name}`, { type: "image/jpeg" }))))
      );
      await renderWithAdd();
      fireEvent.change(screen.getByTestId("job-photo-camera-input"), { target: { files: [jpeg("one.jpg")] } });
      expect(await screen.findByText("Compressing...")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Take photo/ })).toBeDisabled();
      release();
      await waitFor(() => expect(screen.queryByText("Compressing...")).toBeNull());
      expect(trayCount()).toBe("1 / 5");
    });

    it("blocks at 5/5 without auto-saving", async () => {
      await renderWithAdd();
      expect(JOB_PHOTO_TRAY_MAX).toBe(5);
      for (let i = 1; i <= 5; i++) await shoot(`p${i}.jpg`);
      expect(trayCount()).toBe("5 / 5");
      expect(screen.getByText("5/5 full — save first")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Take photo/ })).toBeDisabled();
      expect(uploadHandler).not.toHaveBeenCalled();
      expect(createRepairLog).not.toHaveBeenCalled();

      // Even if a shot sneaks through, it is not added.
      fireEvent.change(screen.getByTestId("job-photo-camera-input"), { target: { files: [jpeg("p6.jpg")] } });
      await waitFor(() => expect(screen.getAllByText("5/5 full — save first").length).toBeGreaterThan(0));
      expect(screen.getAllByRole("img", { name: /^Unsaved photo/ })).toHaveLength(5);
    });

    it("removes a single shot with ✕ and revokes its thumbnail URL", async () => {
      await renderWithAdd();
      await shoot("one.jpg");
      await shoot("two.jpg");
      fireEvent.click(screen.getByRole("button", { name: "Remove unsaved photo 1" }));
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview-1");
      expect(screen.getAllByRole("img", { name: /^Unsaved photo/ })).toHaveLength(1);
      expect(screen.getByRole("img", { name: "Unsaved photo 1" })).toHaveAttribute("src", "blob:preview-2");
      expect(trayCount()).toBe("1 / 5");
      expect(deleteMarkdownImage).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Remove unsaved photo 1" }));
      expect(screen.queryByRole("group", { name: "Unsaved photos" })).toBeNull();
    });

    it("Cancel all asks first: Keep keeps the tray, Discard clears it", async () => {
      await renderWithAdd();
      await shoot("one.jpg");
      await shoot("two.jpg");
      await shoot("three.jpg");

      fireEvent.click(screen.getByRole("button", { name: "Cancel all" }));
      let dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText("Discard 3 unsaved photos?")).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "Keep" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(trayCount()).toBe("3 / 5");

      fireEvent.click(screen.getByRole("button", { name: "Cancel all" }));
      dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("group", { name: "Unsaved photos" })).toBeNull());
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview-1");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview-2");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview-3");
      expect(uploadHandler).not.toHaveBeenCalled();
      expect(createRepairLog).not.toHaveBeenCalled();
    });

    it("Save N photos uploads every shot and creates exactly one repair log, then clears the tray", async () => {
      let releaseSecond: () => void = () => {};
      const secondGate = new Promise<void>((resolve) => (releaseSecond = resolve));
      uploadHandler.mockImplementation(async (file: File) => {
        if (file.name === "c-two.jpg") await secondGate;
        return tempUrl(file.name);
      });
      createRepairLog.mockResolvedValue({});
      const onPhotosSaved = vi.fn();
      await renderWithAdd({ onPhotosSaved });
      await shoot("one.jpg");
      await shoot("two.jpg");
      await shoot("three.jpg");

      fireEvent.click(screen.getByRole("button", { name: "Save 3 photos" }));
      expect(await screen.findByText("Uploading 2/3...")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save 3 photos" })).toBeDisabled();
      expect(createRepairLog).not.toHaveBeenCalled();
      releaseSecond();
      await waitFor(() => expect(createRepairLog).toHaveBeenCalledTimes(1));
      expect(uploadHandler.mock.calls.map(([file]) => (file as File).name)).toEqual(["c-one.jpg", "c-two.jpg", "c-three.jpg"]);
      expect(createRepairLog.mock.calls[0][1].details).toBe(
        photoLogMarkdown([tempUrl("c-one.jpg"), tempUrl("c-two.jpg"), tempUrl("c-three.jpg")])
      );
      await waitFor(() => expect(screen.queryByRole("group", { name: "Unsaved photos" })).toBeNull());
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview-3");
      await waitFor(() => expect(onPhotosSaved).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(listWorkOrderEmailPhotos).toHaveBeenCalledTimes(2));
      expect(deleteMarkdownImage).not.toHaveBeenCalled();
    });

    it("keeps failed uploads in the tray and Retry uploads only those, then saves one log", async () => {
      let failTwo = true;
      uploadHandler.mockImplementation((file: File) => {
        if (file.name === "c-two.jpg" && failTwo) return Promise.reject(new Error("Network down."));
        return Promise.resolve(tempUrl(file.name));
      });
      createRepairLog.mockResolvedValue({});
      await renderWithAdd();
      await shoot("one.jpg");
      await shoot("two.jpg");
      await shoot("three.jpg");

      fireEvent.click(screen.getByRole("button", { name: "Save 3 photos" }));
      expect(await screen.findByText("1 photo couldn't upload. Network down.")).toBeInTheDocument();
      expect(uploadHandler).toHaveBeenCalledTimes(3);
      expect(createRepairLog).not.toHaveBeenCalled();
      expect(screen.getAllByRole("img", { name: /^Unsaved photo/ })).toHaveLength(3);
      expect(screen.getByText("Upload failed")).toBeInTheDocument();

      failTwo = false;
      uploadHandler.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(createRepairLog).toHaveBeenCalledTimes(1));
      expect(uploadHandler.mock.calls.map(([file]) => (file as File).name)).toEqual(["c-two.jpg"]);
      expect(createRepairLog.mock.calls[0][1].details).toBe(
        photoLogMarkdown([tempUrl("c-one.jpg"), tempUrl("c-two.jpg"), tempUrl("c-three.jpg")])
      );
      await waitFor(() => expect(screen.queryByRole("group", { name: "Unsaved photos" })).toBeNull());
    });

    it("keeps uploaded URLs when the log save fails and Retry only re-saves the log", async () => {
      uploadHandler.mockImplementation((file: File) => Promise.resolve(tempUrl(file.name)));
      createRepairLog.mockRejectedValueOnce(new Error("forbidden")).mockResolvedValueOnce({});
      await renderWithAdd();
      await shoot("one.jpg");
      await shoot("two.jpg");

      fireEvent.click(screen.getByRole("button", { name: "Save 2 photos" }));
      expect(await screen.findByText("Couldn't save photos: forbidden")).toBeInTheDocument();
      expect(screen.getAllByRole("img", { name: /^Unsaved photo/ })).toHaveLength(2);
      // Unlike the gallery path, the uploads are kept for the retry.
      expect(deleteMarkdownImage).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(createRepairLog).toHaveBeenCalledTimes(2));
      expect(uploadHandler).toHaveBeenCalledTimes(2);
      expect(createRepairLog.mock.calls[1][1].details).toBe(photoLogMarkdown([tempUrl("c-one.jpg"), tempUrl("c-two.jpg")]));
      await waitFor(() => expect(screen.queryByRole("group", { name: "Unsaved photos" })).toBeNull());
    });

    it("deletes the temp upload when an already-uploaded shot is removed or discarded", async () => {
      uploadHandler.mockImplementation((file: File) =>
        file.name === "c-three.jpg" ? Promise.reject(new Error("Too big.")) : Promise.resolve(tempUrl(file.name))
      );
      await renderWithAdd();
      await shoot("one.jpg");
      await shoot("two.jpg");
      await shoot("three.jpg");
      fireEvent.click(screen.getByRole("button", { name: "Save 3 photos" }));
      await screen.findByText("1 photo couldn't upload. Too big.");

      fireEvent.click(screen.getByRole("button", { name: "Remove unsaved photo 1" }));
      expect(deleteMarkdownImage).toHaveBeenCalledWith(tempUrl("c-one.jpg"));

      fireEvent.click(screen.getByRole("button", { name: "Cancel all" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText("Discard 2 unsaved photos?")).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(screen.queryByRole("group", { name: "Unsaved photos" })).toBeNull());
      expect(deleteMarkdownImage).toHaveBeenCalledWith(tempUrl("c-two.jpg"));
      expect(deleteMarkdownImage).toHaveBeenCalledTimes(2);
      expect(createRepairLog).not.toHaveBeenCalled();
    });

    it("revokes tray thumbnail URLs on unmount", async () => {
      const { unmount } = await renderWithAdd();
      await shoot("one.jpg");
      unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview-1");
    });
  });

  it("renders nothing without view or add permission", () => {
    const { container } = render(<JobPhotosCard referenceId={42} canView={false} canAdd={false} refreshKey="1" />);
    expect(container).toBeEmptyDOMElement();
  });
});
