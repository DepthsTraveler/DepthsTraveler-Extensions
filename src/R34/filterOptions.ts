/** Choices for the score and rating filters, used by search Filters and settings. */
export const SCORE_OPTIONS = [
  { id: "0", title: "Any" },
  { id: "10", title: "10 and up" },
  { id: "25", title: "25 and up" },
  { id: "50", title: "50 and up" },
  { id: "100", title: "100 and up" },
  { id: "250", title: "250 and up" },
  { id: "500", title: "500 and up" },
];

/** The sites' own ratings: safe, questionable, explicit. */
export const RATING_OPTIONS = [
  { id: "any", title: "Any" },
  { id: "explicit", title: "Explicit only" },
  { id: "questionable", title: "Questionable only" },
  { id: "safe", title: "Safe only" },
  { id: "not-explicit", title: "Safe and questionable" },
];

/** How pool searches are ordered. yande.re can't sort by page count. */
export const POOL_SORT_OPTIONS = [
  { id: "updated", title: "Recently updated" },
  { id: "pages", title: "Most pages" },
  { id: "name", title: "A to Z" },
];
