import type { BooruPost } from "./models";

/**
 * Content that sexualizes minors is never shown. These tags are sent as
 * exclusions on sites that accept them, checked on every post before it is
 * displayed, and searches for them return nothing. There is no setting for this.
 */
const EXCLUDED_TAGS = new Set([
  "loli",
  "lolicon",
  "shota",
  "shotacon",
  "toddlercon",
  "toddler",
  "child",
  "children",
  "kid",
  "young",
  "younger",
  "cub",
  "underage",
  "minor",
  "preteen",
  "teenager",
  "infant",
  "baby",
  "aged_down",
  "age_regression",
  "school_uniform_child",
]);

/** Tags most likely to match, sent as exclusions where a site's tag limit allows. */
export const SERVER_EXCLUSIONS = [
  "loli",
  "shota",
  "lolicon",
  "shotacon",
  "toddlercon",
  "young",
  "child",
  "cub",
  "underage",
  "aged_down",
];

function normalize(tag: string): string {
  return tag.trim().toLowerCase().replace(/^-/, "").replace(/\s+/g, "_");
}

export function isExcludedTag(tag: string): boolean {
  return EXCLUDED_TAGS.has(normalize(tag));
}

/** True when a search asks for excluded content (negated tags are fine). */
export function searchAsksForExcluded(tags: string[]): boolean {
  return tags.some((tag) => !tag.startsWith("-") && isExcludedTag(tag));
}

/**
 * Tags that say nothing about what a post shows: "needs tagging" markers,
 * resolution, text, file and source notes. A post with fewer than two other
 * tags is too untagged to check (yande.re's fresh uploads are often just
 * "tagme"), so it isn't shown until the site's taggers get to it.
 */
const NON_CONTENT = /^(tagme|tagme_.*|tag_me|.*_request|.*_needed|highres|absurdres|incredibly_absurdres|lowres|jpeg_artifacts|md5_mismatch|resized|scan|screencap|wallpaper|translated|translation_.*|commentary.*|bad_id|bad_.*_id|duplicate|official_art|sample|resolution_mismatch|\d{4}|.*_text)$/;
const MIN_CONTENT_TAGS = 2;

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

/** Every excluded tag, for asking a site server-side whether a set of posts has any. */
export function excludedTagList(): string[] {
  return [...EXCLUDED_TAGS];
}
