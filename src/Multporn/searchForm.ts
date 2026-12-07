import { AdvancedSearchForm, Section, SelectRow, ToggleRow, type JSONObject } from "@paperback/types";

/** The site's list pages sort by these (its sort_by values). */
export const SORTS = [
  { id: "created", title: "Date" },
  { id: "title", title: "Title" },
  { id: "totalcount", title: "Views" },
  { id: "value", title: "Rating" },
];

export interface MultpornSearchMeta extends JSONObject {
  sort: string;
  reverse: boolean;
}

export const DEFAULT_SEARCH: MultpornSearchMeta = { sort: "created", reverse: false };

/**
 * Natural direction for each sort: Title A to Z; Date, Views and Rating
 * newest, most and highest first. Reverse flips it.
 */
export function sortParams(meta: MultpornSearchMeta | undefined): string {
  const sort = SORTS.some((s) => s.id === meta?.sort) ? (meta?.sort ?? "created") : "created";
  const natural = sort === "title" ? "ASC" : "DESC";
  const order = meta?.reverse ? (natural === "ASC" ? "DESC" : "ASC") : natural;
  return `sort_by=${sort}&sort_order=${order}`;
}

export class MultpornSearchForm extends AdvancedSearchForm {
  private sort: string;
  private reverse: boolean;

  constructor(meta?: MultpornSearchMeta) {
    super();
    this.sort = meta?.sort ?? DEFAULT_SEARCH.sort;
    this.reverse = meta?.reverse ?? DEFAULT_SEARCH.reverse;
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
    return { search: { sort: this.sort, reverse: this.reverse } satisfies MultpornSearchMeta };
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
    ];
  }
}
