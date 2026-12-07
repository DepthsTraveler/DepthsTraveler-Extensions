import { AdvancedSearchForm, Section, SelectRow, ToggleRow, type JSONObject } from "@paperback/types";

/** The site's list pages sort by these (its sort_by values). */
export const SORTS = [
  { id: "created", title: "Date" },
  { id: "title", title: "Title" },
  { id: "totalcount", title: "Views" },
  { id: "value", title: "Rating" },
];

export const STATUS_OPTIONS = [
  { id: "any", title: "Any" },
  { id: "Ongoing", title: "Ongoing" },
  { id: "Completed", title: "Completed" },
];
export const RATING_OPTIONS = [
  { id: "0", title: "Any" },
  { id: "3", title: "3 stars and up" },
  { id: "3.5", title: "3.5 stars and up" },
  { id: "4", title: "4 stars and up" },
  { id: "4.5", title: "4.5 stars and up" },
];
export const PAGES_OPTIONS = [
  { id: "0", title: "Any" },
  { id: "5", title: "5 or more" },
  { id: "10", title: "10 or more" },
  { id: "20", title: "20 or more" },
  { id: "50", title: "50 or more" },
];

export interface MultpornSearchMeta extends JSONObject {
  sort: string;
  reverse: boolean;
  status: string;
  minRating: string;
  minPages: string;
}

export const DEFAULT_SEARCH: MultpornSearchMeta = { sort: "created", reverse: false, status: "any", minRating: "0", minPages: "0" };

/**
 * Natural direction for each sort: Title A to Z; Date, Views and Rating
 * newest, most and highest first. Reverse flips it.
 */
/** True when a comic passes the Show only filters. */
export function passesFilters(
  meta: MultpornSearchMeta | undefined,
  info: { status: string; rating?: number; pageCount?: number },
): boolean {
  if (!meta) return true;
  if (meta.status && meta.status !== "any" && info.status !== meta.status) return false;
  const minRating = Number(meta.minRating ?? 0);
  if (minRating > 0 && (info.rating ?? 0) < minRating) return false;
  const minPages = Number(meta.minPages ?? 0);
  if (minPages > 0 && (info.pageCount ?? 0) < minPages) return false;
  return true;
}

export function sortParams(meta: MultpornSearchMeta | undefined): string {
  const sort = SORTS.some((s) => s.id === meta?.sort) ? (meta?.sort ?? "created") : "created";
  const natural = sort === "title" ? "ASC" : "DESC";
  const order = meta?.reverse ? (natural === "ASC" ? "DESC" : "ASC") : natural;
  return `sort_by=${sort}&sort_order=${order}`;
}

export class MultpornSearchForm extends AdvancedSearchForm {
  private sort: string;
  private reverse: boolean;
  private status: string;
  private minRating: string;
  private minPages: string;

  constructor(meta?: MultpornSearchMeta) {
    super();
    this.sort = meta?.sort ?? DEFAULT_SEARCH.sort;
    this.reverse = meta?.reverse ?? DEFAULT_SEARCH.reverse;
    this.status = meta?.status ?? DEFAULT_SEARCH.status;
    this.minRating = meta?.minRating ?? DEFAULT_SEARCH.minRating;
    this.minPages = meta?.minPages ?? DEFAULT_SEARCH.minPages;
  }

  async updateStatus(value: string[]): Promise<void> {
    this.status = value[0] ?? DEFAULT_SEARCH.status;
    this.reloadForm();
  }

  async updateMinRating(value: string[]): Promise<void> {
    this.minRating = value[0] ?? DEFAULT_SEARCH.minRating;
    this.reloadForm();
  }

  async updateMinPages(value: string[]): Promise<void> {
    this.minPages = value[0] ?? DEFAULT_SEARCH.minPages;
    this.reloadForm();
  }

  async updateSort(value: string[]): Promise<void> {
    this.sort = value[0] ?? DEFAULT_SEARCH.sort;
    this.reloadForm();
  }

  async updateReverse(value: boolean): Promise<void> {
    this.reverse = value;
    this.reloadForm();
  }

  getSearchQueryMetadata() {
    return {
      search: {
        sort: this.sort,
        reverse: this.reverse,
        status: this.status,
        minRating: this.minRating,
        minPages: this.minPages,
      } satisfies MultpornSearchMeta,
    };
  }

  override getSections() {
    const reverseTitle = this.sort === "title" ? "Z to A" : this.sort === "created" ? "Oldest first" : "Lowest first";
    return [
      Section(
        { id: "sort", header: "Sort", footer: "Title sorts A to Z; Date, Views and Rating put the newest, most viewed or highest rated first." },
        [
          SelectRow("sort", {
            title: "Sort by",
            value: [this.sort],
            options: SORTS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector<MultpornSearchForm, (value: string[]) => Promise<void>>(this, "updateSort"),
          }),
          ToggleRow("reverse", {
            title: reverseTitle,
            value: this.reverse,
            onValueChange: Application.Selector<MultpornSearchForm, (value: boolean) => Promise<void>>(this, "updateReverse"),
          }),
        ],
      ),
      Section(
        { id: "filters", header: "Show only", footer: "These apply to every search mode. Title search can't sort, but these filters still work there." },
        [
          SelectRow("status", {
            title: "Status",
            value: [this.status],
            options: STATUS_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector<MultpornSearchForm, (value: string[]) => Promise<void>>(this, "updateStatus"),
          }),
          SelectRow("min-rating", {
            title: "Rating",
            value: [this.minRating],
            options: RATING_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector<MultpornSearchForm, (value: string[]) => Promise<void>>(this, "updateMinRating"),
          }),
          SelectRow("min-pages", {
            title: "Pages",
            value: [this.minPages],
            options: PAGES_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector<MultpornSearchForm, (value: string[]) => Promise<void>>(this, "updateMinPages"),
          }),
        ],
      ),
    ];
  }
}
