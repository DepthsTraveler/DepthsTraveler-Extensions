import type { BooruPost } from "./models";

function normalize(tag: string): string {
  return tag.trim().toLowerCase().replace(/^-/, "").replace(/\s+/g, "_");
}

/**
 * Tags that say nothing about what a post shows: "needs tagging" markers,
 * resolution, text, file and source notes. A post with fewer than two other
 * tags is too untagged to check (yande.re's fresh uploads are often just
 * "tagme"), so it isn't shown until the site's taggers get to it.
 */
const NON_CONTENT = /^(tagme|tagme_.*|tag_me|.*_request|.*_needed|highres|absurdres|incredibly_absurdres|lowres|jpeg_artifacts|md5_mismatch|resized|scan|screencap|wallpaper|translated|translation_.*|commentary.*|bad_id|bad_.*_id|duplicate|official_art|sample|resolution_mismatch|\d{4}|.*_text)$/;
const MIN_CONTENT_TAGS = 0;

export function hasEnoughTags(post: BooruPost): boolean {
  let count = 0;
  for (const tag of post.tags) {
    if (!NON_CONTENT.test(tag) && ++count >= MIN_CONTENT_TAGS) return true;
  }
  return false;
}

export function isAllowed(post: BooruPost, hiddenTags: Set<string>): boolean {
  if (!hasEnoughTags(post)) return false;
  return !post.tags.some((tag) => isExcludedTag(tag) || hiddenTags.has(normalize(tag)));
}

export function parseTagList(text: string): Set<string> {
  return new Set(text.split(/[\s,]+/).map(normalize).filter(Boolean));
}
