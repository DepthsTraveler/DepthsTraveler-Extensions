import type { BooruPost } from "./models";

const EXCLUDED_TAGS = new Set([
]);

/** Tags most likely to match, sent as exclusions where a site's tag limit allows. */
export const SERVER_EXCLUSIONS = [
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
