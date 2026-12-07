/**
 * Content that sexualizes minors is never shown. Every comic's full tag list
 * is checked before it appears anywhere (lists, search, details, reading), and
 * searches for these terms return nothing. There is no setting for this.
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
  "kids",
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

/** Lowercase with underscores, so "Aged Down", "aged-down" and "aged_down" match. */
export function normalize(tag: string): string {
  return tag
    .trim()
    .toLowerCase()
    .replace(/^-/, "")
    .replace(/[\s\-]+/g, "_")
    .replace(/_+/g, "_");
}

export function isExcludedTag(tag: string): boolean {
  return EXCLUDED_TAGS.has(normalize(tag));
}

/** True when any word of a search names excluded content. */
export function searchAsksForExcluded(query: string): boolean {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((w) => EXCLUDED_TAGS.has(w))) return true;
  // Two-word tags such as "aged down".
  return words.some((w, i) => i + 1 < words.length && EXCLUDED_TAGS.has(`${w}_${words[i + 1]}`));
}

/** Tags are given as both the link slug and the shown name; either can match. */
export function isAllowed(tags: string[], hiddenTags: Set<string>): boolean {
  return !tags.some((tag) => isExcludedTag(tag) || hiddenTags.has(normalize(tag)));
}

export function parseTagList(text: string): Set<string> {
  return new Set(text.split(/[\n,]+/).map(normalize).filter(Boolean));
}
