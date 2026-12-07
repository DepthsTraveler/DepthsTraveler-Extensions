import { AdvancedSearchForm, ContentRating, Section, SelectRow, type JSONObject } from "@paperback/types";
import { POOL_SORT_OPTIONS, RATING_OPTIONS, SCORE_OPTIONS } from "./filterOptions";
import type { BooruPost } from "./models";
import { getDefaultFilters } from "./settings";

export interface R34SearchMeta extends JSONObject {
  minScore: string;
  rating: string;
  poolSort: string;
}

export function defaultSearch(): R34SearchMeta {
  return { ...getDefaultFilters(), poolSort: "updated" };
}

/** True when a post passes the search filters. */
export function passesFilters(meta: R34SearchMeta | undefined, post: BooruPost): boolean {
  if (!meta) return true;
  if (post.score < Number(meta.minScore ?? 0)) return false;
  switch (meta.rating) {
    case "explicit":
      return post.rating === ContentRating.ADULT;
    case "questionable":
      return post.rating === ContentRating.MATURE;
    case "safe":
      return post.rating === ContentRating.EVERYONE;
    case "not-explicit":
      return post.rating !== ContentRating.ADULT;
    default:
      return true;
  }
}

export class R34SearchForm extends AdvancedSearchForm {
  private minScore: string;
  private rating: string;
  private poolSort: string;

  constructor(meta?: R34SearchMeta) {
    super();
    const start = meta ?? defaultSearch();
    this.minScore = start.minScore;
    this.rating = start.rating;
    this.poolSort = start.poolSort ?? "updated";
  }

  async updatePoolSort(value: string[]): Promise<void> {
    this.poolSort = value[0] ?? "updated";
    this.reloadForm();
  }

  async updateScore(value: string[]): Promise<void> {
    this.minScore = value[0] ?? "0";
    this.reloadForm();
  }

  async updateRating(value: string[]): Promise<void> {
    this.rating = value[0] ?? "any";
    this.reloadForm();
  }

  getSearchQueryMetadata() {
    return { search: { minScore: this.minScore, rating: this.rating, poolSort: this.poolSort } satisfies R34SearchMeta };
  }

  override getSections() {
    return [
      Section(
        { id: "filters", header: "Show only", footer: "The site and sort are in the sort menu. Albums keep every post regardless of these." },
        [
          SelectRow("score", {
            title: "Score",
            value: [this.minScore],
            options: SCORE_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector<R34SearchForm, (value: string[]) => Promise<void>>(this, "updateScore"),
          }),
          SelectRow("rating", {
            title: "Rating",
            value: [this.rating],
            options: RATING_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector<R34SearchForm, (value: string[]) => Promise<void>>(this, "updateRating"),
          }),
        ],
      ),
      Section(
        { id: "pools", header: "Pools", footer: "Order for the Pools searches. yande.re can't sort by pages, so Most pages shows its recently updated pools." },
        [
          SelectRow("pool-sort", {
            title: "Order",
            value: [this.poolSort],
            options: POOL_SORT_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector<R34SearchForm, (value: string[]) => Promise<void>>(this, "updatePoolSort"),
          }),
        ],
      ),
    ];
  }
}
