/**
 * Rehype helpers for laying out photos embedded in repair-log / work-notes
 * markdown. Display-only: stored markdown and image files are never modified.
 */

type HastProperties = Record<string, unknown>;
export type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: HastProperties;
  children?: HastNode[];
};

export type GalleryPhoto = { src: string; alt: string };

const GENERIC_ALT = /^(image|embedded image|photo \d+)$/i;

export function isGenericAlt(alt: unknown) {
  if (typeof alt !== "string") return true;
  const trimmed = alt.trim();
  return trimmed === "" || GENERIC_ALT.test(trimmed);
}

export function describePhotoAlt(alt: unknown, index: number, total: number) {
  if (!isGenericAlt(alt)) return (alt as string).trim();
  return total > 1 ? `Repair photo ${index + 1} of ${total}` : "Repair photo";
}

/** Returns the explicit positive pixel width, or undefined (e.g. "inherit"). */
export function explicitWidth(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function isLargePhoto(title: unknown, width: unknown) {
  return typeof title === "string" && title.trim().toLowerCase() === "large" && explicitWidth(width) === undefined;
}

const isElement = (node: HastNode, tag?: string) => node.type === "element" && (!tag || node.tagName === tag);
const isWhitespace = (node: HastNode) => node.type === "text" && !(node.value ?? "").trim();

/** Images inside this `<p>` when its non-whitespace children are only `<img>` / `<br>`; otherwise null. */
function photoOnlyImages(node: HastNode): HastNode[] | null {
  if (!isElement(node, "p")) return null;
  const images: HastNode[] = [];
  for (const child of node.children ?? []) {
    if (isElement(child, "img")) images.push(child);
    else if (!isElement(child, "br") && !isWhitespace(child)) return null;
  }
  return images.length ? images : null;
}

function element(tagName: string, properties: HastProperties, children: HastNode[]): HastNode {
  return { type: "element", tagName, properties, children };
}

function collectImages(node: HastNode, out: HastNode[]) {
  if (isElement(node, "img")) out.push(node);
  for (const child of node.children ?? []) collectImages(child, out);
}

/** Lay out one run of photo images: Large photos on their own row, 2+ others in a strip. */
function layoutRun(images: HastNode[]): HastNode[] {
  const out: HastNode[] = [];
  let pending: HastNode[] = [];
  const flush = () => {
    if (pending.length >= 2) {
      pending.forEach((img) => (img.properties!.dataPhotoGroup = "multi"));
      out.push(
        element("div", { dataPhotoStrip: "true", className: ["my-2", "flex", "flex-wrap", "items-start", "gap-2", "break-inside-avoid"] }, pending)
      );
    } else if (pending.length === 1) {
      out.push(element("p", {}, pending));
    }
    pending = [];
  };
  for (const img of images) {
    img.properties!.dataPhotoGroup = "single";
    if (isLargePhoto(img.properties!.title, img.properties!.width)) {
      flush();
      out.push(element("p", {}, [img]));
    } else {
      pending.push(img);
    }
  }
  flush();
  return out;
}

function groupChildren(parent: HastNode) {
  const children = parent.children;
  if (!children) return;
  const next: HastNode[] = [];
  let i = 0;
  while (i < children.length) {
    const first = photoOnlyImages(children[i]);
    if (!first) {
      groupChildren(children[i]);
      next.push(children[i]);
      i += 1;
      continue;
    }
    // Extend the run across further photo-only paragraphs (whitespace between them is dropped).
    const images = [...first];
    let end = i + 1;
    let j = i + 1;
    while (j < children.length) {
      if (isWhitespace(children[j])) {
        j += 1;
        continue;
      }
      const more = photoOnlyImages(children[j]);
      if (!more) break;
      images.push(...more);
      j += 1;
      end = j;
    }
    if (images.length === 1) {
      images[0].properties!.dataPhotoGroup = "single";
      next.push(children[i]);
    } else {
      next.push(...layoutRun(images));
    }
    i = end;
  }
  parent.children = next;
}

/**
 * Rehype plugin (run AFTER sanitizing): numbers every `<img>` with
 * `data-photo-index` / `data-photo-total`, replaces generic alt text with a
 * descriptive one, and groups consecutive photos into `data-photo-strip` rows.
 * `onGallery` receives the ordered photo list for lightbox navigation.
 */
export function rehypePhotoLayout(options: { onGallery?: (photos: GalleryPhoto[]) => void } = {}) {
  return (tree: HastNode) => {
    const images: HastNode[] = [];
    collectImages(tree, images);
    const total = images.length;
    images.forEach((img, index) => {
      const props = (img.properties ??= {});
      props.alt = describePhotoAlt(props.alt, index, total);
      props.dataPhotoIndex = index;
      props.dataPhotoTotal = total;
      props.dataPhotoGroup = "single";
    });
    groupChildren(tree);
    options.onGallery?.(
      images.map((img) => ({ src: String(img.properties!.src ?? ""), alt: img.properties!.alt as string }))
    );
  };
}
