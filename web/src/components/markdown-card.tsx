import { useState, type CSSProperties } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import { rehypeSanitizeAllowlist } from "@/lib/rehype-sanitize-allowlist";
import { normalizeMarkdownInput } from "@/lib/markdown";
import { explicitWidth, isLargePhoto, rehypePhotoLayout, type GalleryPhoto } from "@/lib/markdown-photos";
import { cn } from "@/lib/utils";

export type PhotoGallery = { photos: GalleryPhoto[]; index: number };
export type ImageClickHandler = (src: string, alt?: string | null, gallery?: PhotoGallery) => void;

export function parseImageDimension(value: number | string | undefined) {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function hasClass(className: unknown, name: string) {
  return typeof className === "string" && className.split(/\s+/).includes(name);
}

/**
 * Heading styles shared by read views. Heading 4-6 keep the body size but stay
 * bold, so picking them in the editor still shows (Tailwind preflight resets headings).
 */
export const markdownHeadingComponents: Components = {
  h1: ({ children }) => <h1 className="mb-2 text-2xl font-semibold">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-2 text-xl font-semibold">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-2 text-lg font-semibold">{children}</h3>,
  h4: ({ children }) => <h4 className="mb-2 font-semibold">{children}</h4>,
  h5: ({ children }) => <h5 className="mb-2 font-semibold">{children}</h5>,
  h6: ({ children }) => <h6 className="mb-2 font-semibold text-muted-foreground">{children}</h6>
};

/**
 * The shared `react-markdown` component overrides used to render saved
 * repair-log / work-order markdown in the card. Kept in one place so the
 * sanitizer wiring and styling stay identical between the bordered block and
 * the inline variants.
 */
export function createMarkdownComponents(onImageClick?: ImageClickHandler, getGallery?: () => GalleryPhoto[]): Components {
  return {
    p: ({ children }) => <p className="mb-2 leading-6 last:mb-0">{children}</p>,
    a: ({ children, href }) => (
      <a href={href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2 break-all">
        {children}
      </a>
    ),
    ...markdownHeadingComponents,
    ul: ({ children, className }) => (
      <ul className={cn("mb-2 list-disc pl-6", hasClass(className, "contains-task-list") && "list-none pl-0")}>{children}</ul>
    ),
    ol: ({ children }) => <ol className="mb-2 list-decimal pl-6">{children}</ol>,
    // Task-list items carry a `task-list-item` class and their own checkbox, so
    // hide the list bullet to avoid showing both a bullet and a checkbox.
    li: ({ children, className }) => (
      <li className={cn(hasClass(className, "task-list-item") && "list-none")}>{children}</li>
    ),
    img: (props) => {
      const { src, alt, width, title } = props;
      if (!src) return null;
      const data = props as Record<string, unknown>;
      const photoAlt = alt || "Repair photo";
      return (
        <PhotoSlot
          src={src}
          alt={photoAlt}
          width={width}
          title={title}
          multi={data["data-photo-group"] === "multi"}
          onClick={() => {
            const photos = getGallery?.() ?? [];
            const gallery = photos.length
              ? { photos, index: Number(data["data-photo-index"] ?? 0) }
              : { photos: [{ src, alt: photoAlt }], index: 0 };
            onImageClick?.(src, alt, gallery);
          }}
        />
      );
    },
    u: ({ children }) => <u className="underline">{children}</u>,
    blockquote: ({ children }) => (
      <blockquote className="mb-2 border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>
    ),
    hr: () => <hr className="my-3 border-border" />,
    strong: ({ children }) => <strong className="font-semibold">{children}</strong>
  };
}

export function MarkdownContent({ value, onImageClick }: { value: string | null; onImageClick?: ImageClickHandler }) {
  const normalized = normalizeMarkdownInput(value);
  const content = normalized || "-";
  // Filled synchronously by the rehype plugin during render; read at click time.
  let gallery: GalleryPhoto[] = [];
  const onGallery = (photos: GalleryPhoto[]) => {
    gallery = photos;
  };
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeRaw, rehypeSanitizeAllowlist, [rehypePhotoLayout, { onGallery }]]}
      components={createMarkdownComponents(onImageClick, () => gallery)}
    >
      {content}
    </ReactMarkdown>
  );
}

const PHOTO_FRAME =
  "break-inside-avoid rounded border border-border hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

/**
 * Display sizing for one embedded photo. Precedence: explicit dragged width >
 * `Large` title > responsive Medium default (single photo or multi-photo strip).
 */
export function photoSizing({ width, title, multi }: { width?: unknown; title?: unknown; multi: boolean }) {
  const parsedWidth = explicitWidth(width);
  const slot = multi
    ? "inline-block align-top max-w-[calc((100%-0.5rem)/2)] md:max-w-[192px] lg:max-w-[220px]"
    : "my-2 inline-block align-top max-w-full";
  if (parsedWidth !== undefined) {
    // No height attribute: h-auto keeps the aspect ratio when max-w-full caps the width.
    const imgStyle: CSSProperties = { width: parsedWidth };
    if (!multi && parsedWidth < 140) imgStyle.minWidth = "min(100%, 140px)";
    return { slot, img: "max-w-full h-auto object-contain", imgStyle };
  }
  if (isLargePhoto(title, width)) {
    return { slot: "block w-full my-2", img: "w-full max-w-full h-auto object-contain" };
  }
  return {
    slot,
    img: multi
      ? "max-w-full max-h-[160px] md:max-h-[160px] lg:max-h-[180px] w-auto h-auto object-contain"
      : "max-w-full md:max-w-[320px] max-h-[240px] w-auto h-auto object-contain"
  };
}

function PhotoSlot({ src, alt, width, title, multi, onClick }: {
  src: string;
  alt: string;
  width?: unknown;
  title?: string;
  multi: boolean;
  onClick: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const sizing = photoSizing({ width, title, multi });
  if (failed) {
    return (
      <span
        role="group"
        aria-label={alt}
        className={cn(
          sizing.slot,
          "break-inside-avoid inline-flex w-auto items-center gap-2 rounded border border-border bg-muted px-3 py-1 text-sm text-muted-foreground"
        )}
      >
        Photo unavailable
        <button
          type="button"
          className="min-h-11 rounded border border-border bg-white px-3 text-foreground lg:min-h-8"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </button>
      </span>
    );
  }
  return (
    <button type="button" className={cn(sizing.slot, PHOTO_FRAME, "cursor-zoom-in")} onClick={onClick}>
      <img
        key={attempt}
        src={src}
        alt={alt}
        title={title || undefined}
        loading="lazy"
        decoding="async"
        style={sizing.imgStyle}
        className={cn("block rounded", sizing.img)}
        onError={() => setFailed(true)}
      />
    </button>
  );
}
