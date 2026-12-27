import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorCameraDialog } from "./editor-camera-dialog";

const stop = vi.fn();
const getUserMedia = vi.fn();
const stream = { getTracks: () => [{ stop }] };
const drawImage = vi.fn();
const insert = vi.fn();
const close = vi.fn();
const gallery = vi.fn();
const deviceCamera = vi.fn();
function mount() {
  return render(<EditorCameraDialog onInsert={insert} onClose={close} onGallery={gallery} onDeviceCamera={deviceCamera} onRestoreFocus={vi.fn()} />);
}
async function makeLive(container: HTMLElement) {
  const video = container.ownerDocument.querySelector("video")!;
  Object.defineProperties(video, { videoWidth: { value: 4032 }, videoHeight: { value: 3024 } });
  await waitFor(() => expect(video.srcObject).toBe(stream));
  fireEvent.loadedMetadata(video);
  return video;
}
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  getUserMedia.mockResolvedValue(stream);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) { callback(new Blob(["photo"], { type: "image/jpeg" })); });
  let photoNumber = 0;
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => `blob:photo-${++photoNumber}`) });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("editor camera", () => {
  it("starts the environment camera, captures actual dimensions, numbers/removes photos, and inserts remaining files", async () => {
    const { container, unmount } = mount();
    expect(screen.getByRole("dialog", { name: "Camera" })).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("Starting camera…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Insert (0)" })).toBeDisabled();
    expect(screen.getByText("No photos yet")).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: "environment" } }, audio: false });
    const video = await makeLive(container);
    expect(video).toHaveAttribute("playsinline");
    expect(video.autoplay).toBe(true);
    expect(video.muted).toBe(true);
    await waitFor(() => expect(screen.getByRole("button", { name: "Take photo" })).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
    await screen.findByAltText("Photo 1");
    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
    await screen.findByAltText("Photo 2");
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 4032, 3024);
    const canvas = vi.mocked(HTMLCanvasElement.prototype.toBlob).mock.instances[0];
    expect(canvas.width).toBe(4032);
    expect(canvas.height).toBe(3024);
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.92);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    expect(screen.queryByAltText("Photo 2")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Insert (1)" }));
    expect(insert).toHaveBeenCalledWith([expect.any(File)]);
    expect(stop).toHaveBeenCalled();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it.each(["close", "Escape"])("stops tracks on %s and on unmount", async (method) => {
    const { container, unmount } = mount();
    await makeLive(container);
    if (method === "close") fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
    else fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalled();
    unmount();
  });

  it("stops a stream that resolves after unmount", async () => {
    let resolve!: (value: typeof stream) => void;
    getUserMedia.mockReturnValue(new Promise((done) => { resolve = done; }));
    const { unmount } = mount();
    unmount();
    await act(async () => resolve(stream));
    expect(stop).toHaveBeenCalledOnce();
  });

  it("traps Tab and Shift+Tab inside the camera and stops a live stream on unmount", async () => {
    const { container, unmount } = mount();
    await makeLive(container);
    const shutter = screen.getByRole("button", { name: "Take photo" });
    const closeButton = screen.getByRole("button", { name: "Close camera" });
    shutter.focus();
    fireEvent.keyDown(shutter, { key: "Tab" });
    expect(closeButton).toHaveFocus();
    fireEvent.keyDown(closeButton, { key: "Tab", shiftKey: true });
    expect(shutter).toHaveFocus();
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  });

  it.each(["NotAllowedError", "NotFoundError", "NotReadableError"])("offers device camera and Gallery on %s", async (name) => {
    getUserMedia.mockRejectedValue(new DOMException("Unavailable", name));
    mount();
    const message = await screen.findByText(/Camera is blocked or not available/);
    await waitFor(() => expect(message).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "Use device camera" }));
    expect(deviceCamera).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Gallery", exact: true }));
    expect(gallery).toHaveBeenCalledOnce();
  });

  it("offers the fallback when mediaDevices is absent", async () => {
    Object.defineProperty(navigator, "mediaDevices", { value: undefined });
    mount();
    expect(await screen.findByText(/Camera is blocked or not available/)).toBeInTheDocument();
  });
});
