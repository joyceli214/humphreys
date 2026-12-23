// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);
import { MarkdownContent } from "./markdown-card";
import { PhotoLightbox } from "./photo-lightbox";
import { WorkNotesImageToolbar, applyImageDisplaySize } from "./work-notes-image-toolbar";

const node = { setTitle: vi.fn(), setWidthAndHeight: vi.fn(), remove: vi.fn() };
vi.mock("@lexical/react/LexicalComposerContext", () => ({
  useLexicalComposerContext: () => [{ update: (fn: () => void) => fn() }]
}));
vi.mock("lexical", () => ({ $getNodeByKey: () => node }));

const PHOTOS = "**Photos**\n\n![Photo 1](https://x/1.jpg)\n\n![Photo 2](https://x/2.jpg)\n\n![Photo 3](https://x/3.jpg)";

describe("MarkdownContent photos", () => {
  it("renders a single default photo at responsive Medium size", () => {
    const { container } = render(<MarkdownContent value={"![](https://x/1.jpg)"} />);
    const img = container.querySelector("img")!;
    for (const c of ["max-w-full", "md:max-w-[320px]", "max-h-[240px]", "w-auto", "h-auto", "object-contain"]) expect(img.classList).toContain(c);
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("decoding")).toBe("async");
    expect(img.alt).toBe("Repair photo");
    expect(img.closest("button")!.classList).toContain("break-inside-avoid");
    expect(container.querySelector("[data-photo-strip]")).toBeNull();
  });

  it("groups consecutive photos into a strip with descriptive alt text", () => {
    const { container } = render(<MarkdownContent value={PHOTOS} />);
    const strip = container.querySelector('[data-photo-strip="true"]')!;
    for (const c of ["flex", "flex-wrap", "items-start", "gap-2"]) expect(strip.classList).toContain(c);
    const imgs = strip.querySelectorAll("img");
    expect([...imgs].map((i) => i.alt)).toEqual(["Repair photo 1 of 3", "Repair photo 2 of 3", "Repair photo 3 of 3"]);
    expect(imgs[0].classList).toContain("max-h-[160px]");
    expect(imgs[0].closest("button")!.className).toContain("max-w-[calc((100%-0.5rem)/2)]");
  });

  it("keeps custom alt text and groups same-line photos", () => {
    const { container } = render(<MarkdownContent value={"![Burnt cap C12](https://x/1.jpg) ![](https://x/2.jpg)"} />);
    const imgs = container.querySelectorAll("[data-photo-strip] img");
    expect([...imgs].map((i) => i.getAttribute("alt"))).toEqual(["Burnt cap C12", "Repair photo 2 of 2"]);
  });

  it("renders Large photos full width outside the strip", () => {
    const value = '![Photo 1](https://x/1.jpg "large")\n\n![Photo 2](https://x/2.jpg)\n\n![Photo 3](https://x/3.jpg)';
    const { container } = render(<MarkdownContent value={value} />);
    const large = container.querySelector('img[src="https://x/1.jpg"]')!;
    for (const c of ["w-full", "max-w-full", "h-auto"]) expect(large.classList).toContain(c);
    expect(large.className).not.toContain("max-h-");
    expect(large.closest("[data-photo-strip]")).toBeNull();
    expect(container.querySelectorAll("[data-photo-strip] img")).toHaveLength(2);
  });

  it("honors explicit dragged width without a distorting height", () => {
    const { container } = render(<MarkdownContent value={'<img width="160" height="120" src="https://x/1.jpg" />'} />);
    const img = container.querySelector("img")!;
    expect(img.style.width).toBe("160px");
    expect(img.hasAttribute("height")).toBe(false);
    expect(img.classList).toContain("max-w-full");
    expect(img.classList).toContain("h-auto");
    expect(img.style.minWidth).toBe("");
  });

  it("applies a readable phone floor to tiny single photos", () => {
    const { container } = render(<MarkdownContent value={'<img width="80" height="60" src="https://x/1.jpg" />'} />);
    expect(container.querySelector("img")!.style.minWidth).toBe("min(100%, 140px)");
  });

  it("shows a compact fallback with Retry when a photo fails", () => {
    const { container } = render(<MarkdownContent value={"![](https://x/broken.jpg)"} />);
    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("Photo unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("passes the gallery to onImageClick", () => {
    const onImageClick = vi.fn();
    const { container } = render(<MarkdownContent value={PHOTOS} onImageClick={onImageClick} />);
    fireEvent.click(container.querySelectorAll("img")[1].closest("button")!);
    expect(onImageClick).toHaveBeenCalledWith("https://x/2.jpg", "Repair photo 2 of 3", {
      photos: [
        { src: "https://x/1.jpg", alt: "Repair photo 1 of 3" },
        { src: "https://x/2.jpg", alt: "Repair photo 2 of 3" },
        { src: "https://x/3.jpg", alt: "Repair photo 3 of 3" }
      ],
      index: 1
    });
  });
});

describe("PhotoLightbox", () => {
  const photos = [1, 2, 3].map((n) => ({ src: `https://x/${n}.jpg`, alt: `Photo ${n}` }));

  function setup(index = 0) {
    const onIndexChange = vi.fn();
    const onClose = vi.fn();
    const utils = render(<PhotoLightbox open photos={photos} index={index} onIndexChange={onIndexChange} onClose={onClose} />);
    return { ...utils, onIndexChange, onClose };
  }

  it("renders counter and 44px controls; navigates by buttons and keys", () => {
    const { onIndexChange, onClose } = setup();
    expect(screen.getByText("1 / 3")).toBeTruthy();
    for (const name of ["Previous photo", "Next photo", "Close", "100%"]) {
      expect(screen.getByRole("button", { name }).className).toContain("min-h-11 min-w-11");
    }
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Previous photo" }));
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("toggles Fit/100% and resets zoom when the photo changes", () => {
    const { rerender, onIndexChange, onClose } = setup();
    const img = () => screen.getByRole("dialog").querySelector("img")!;
    expect(img().classList).toContain("max-h-[80vh]");
    fireEvent.click(screen.getByRole("button", { name: "100%" }));
    expect(img().classList).toContain("max-w-none");
    expect(img().classList).toContain("max-h-none");
    expect(img().classList).not.toContain("max-h-[80vh]");
    expect(img().classList).not.toContain("max-w-full");
    rerender(<PhotoLightbox open photos={photos} index={1} onIndexChange={onIndexChange} onClose={onClose} />);
    expect(img().classList).toContain("max-h-[80vh]");
    expect(screen.getByRole("button", { name: "100%" })).toBeTruthy();
  });
});

describe("WorkNotesImageToolbar", () => {
  it("renders Normal, Large and Delete buttons with 44px touch targets", () => {
    render(<WorkNotesImageToolbar nodeKey="1" title="" width="inherit" />);
    for (const name of ["Normal", "Large", "Delete image"]) {
      expect(screen.getByRole("button", { name }).className).toContain("min-h-11");
    }
    expect(screen.getByRole("button", { name: "Normal" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("Large sets title large and resets dimensions; Normal clears title", () => {
    render(<WorkNotesImageToolbar nodeKey="1" title="" width={200} />);
    fireEvent.click(screen.getByRole("button", { name: "Large" }));
    expect(node.setWidthAndHeight).toHaveBeenLastCalledWith("inherit", "inherit");
    expect(node.setTitle).toHaveBeenLastCalledWith("large");
    fireEvent.click(screen.getByRole("button", { name: "Normal" }));
    expect(node.setWidthAndHeight).toHaveBeenLastCalledWith("inherit", "inherit");
    expect(node.setTitle).toHaveBeenLastCalledWith("");
    fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
    expect(node.remove).toHaveBeenCalled();
  });

  it("applyImageDisplaySize works on a plain node", () => {
    const n = { setTitle: vi.fn(), setWidthAndHeight: vi.fn() };
    applyImageDisplaySize(n, "large");
    expect(n.setTitle).toHaveBeenCalledWith("large");
  });
});
