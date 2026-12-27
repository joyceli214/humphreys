/** Title the portal stores on every markdown image that has no size title (e.g. `"large"`). */
export const DEFAULT_MARKDOWN_IMAGE_TITLE = "Image";

const markdownImageWithMetadataPattern = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g;

/**
 * Gives every markdown image a non-empty alt text and title. Editor pages pass each change through
 * this, so editor content that is already normalized round-trips unchanged; anything else is fed
 * back to the editor as a different markdown string and re-imported.
 */
export function normalizeMarkdownImageMetadata(markdown: string) {
  return markdown.replace(markdownImageWithMetadataPattern, (_, altText: string, imageURL: string, title: string | undefined) => {
    const normalizedAlt = altText.trim() || DEFAULT_MARKDOWN_IMAGE_TITLE;
    const normalizedTitle = (title ?? "").trim() || DEFAULT_MARKDOWN_IMAGE_TITLE;
    const escapedAlt = normalizedAlt.replace(/]/g, "\\]");
    const escapedTitle = normalizedTitle.replace(/"/g, '\\"');
    return `![${escapedAlt}](${imageURL} "${escapedTitle}")`;
  });
}

/** Alt text that survives normalization unchanged: no brackets/backslashes, trimmed, never empty. */
export function markdownImageAltText(name: string) {
  return name.replace(/[[\]\\]/g, " ").replace(/\s+/g, " ").trim() || DEFAULT_MARKDOWN_IMAGE_TITLE;
}
