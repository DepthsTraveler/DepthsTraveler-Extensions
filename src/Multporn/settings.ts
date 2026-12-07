import { Form, InputRow, Section, SelectRow, ToggleRow } from "@paperback/types";
import { LANGUAGES } from "./language";
import { PAGES_OPTIONS, RATING_OPTIONS, STATUS_OPTIONS } from "./filterOptions";

const HIDDEN_TAGS_KEY = "mp_hidden_tags";
const ORIGINAL_KEY = "mp_original_images";
const LANGUAGE_KEY = "mp_language";
const BUILTIN_ROWS_KEY = "mp_builtin_rows";

export const BUILTIN_ROWS = [
  { id: "new", title: "New" },
  { id: "best", title: "Best" },
  { id: "updated-comics", title: "Updated Comics" },
  { id: "updated-manga", title: "Updated Manga" },
  { id: "random", title: "Random" },
];

export function getBuiltinRows(): string[] {
  const stored = Application.getState(BUILTIN_ROWS_KEY) as string[] | undefined;
  return Array.isArray(stored) ? stored : BUILTIN_ROWS.map((r) => r.id);
}
const ROW_KEYS = {
  tag: "mp_rows_tags",
  series: "mp_rows_series",
  character: "mp_rows_characters",
  artist: "mp_rows_artists",
} as const;
const HIDDEN_ARTISTS_KEY = "mp_hidden_artists";
const HIDDEN_SERIES_KEY = "mp_hidden_series";
const SHARP_COVERS_KEY = "mp_sharp_covers";
const DEFAULT_FILTERS_KEY = "mp_default_filters";

export function getHiddenArtists(): string[] {
  return splitNames((Application.getState(HIDDEN_ARTISTS_KEY) as string | undefined) ?? "");
}

export function getHiddenSeries(): string[] {
  return splitNames((Application.getState(HIDDEN_SERIES_KEY) as string | undefined) ?? "");
}

/** Larger list covers (about 610 px wide instead of 390). */
export function getSharpCovers(): boolean {
  return (Application.getState(SHARP_COVERS_KEY) as boolean | undefined) ?? false;
}

/** Show only filters every search starts with. */
export function getDefaultFilters(): { status: string; minRating: string; minPages: string } {
  const stored = Application.getState(DEFAULT_FILTERS_KEY) as { status?: string; minRating?: string; minPages?: string } | undefined;
  return { status: stored?.status ?? "any", minRating: stored?.minRating ?? "0", minPages: stored?.minPages ?? "0" };
}

function splitNames(text: string): string[] {
  return text.split(",").map((t) => t.trim()).filter(Boolean);
}
export type RowKind = keyof typeof ROW_KEYS;

export function getLanguage(): string {
  return (Application.getState(LANGUAGE_KEY) as string | undefined) ?? "all";
}

/** Names typed for custom home rows, e.g. tags "oral, big tits". */
export function getRowNames(kind: RowKind): string[] {
  const text = (Application.getState(ROW_KEYS[kind]) as string | undefined) ?? "";
  return text.split(",").map((t) => t.trim()).filter(Boolean);
}

export function getHiddenTagsText(): string {
  return (Application.getState(HIDDEN_TAGS_KEY) as string | undefined) ?? "";
}

/** Original files can be 5 to 10 MB a page; the default is the site's 1500 px version. */
export function getUseOriginals(): boolean {
  return (Application.getState(ORIGINAL_KEY) as boolean | undefined) ?? false;
}

export class MultpornSettingsForm extends Form {
  override getSections() {
    return [
      Section(
        {
          id: "images",
          header: "Images",
          footer: "Original files are full resolution, often 5 to 10 MB a page. Off loads the site's large version, about 1500 pixels.",
        },
        [
          ToggleRow("originals", {
            title: "Original image files",
            value: getUseOriginals(),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onOriginalsChange"),
          }),
        ],
      ),
      Section(
        {
          id: "covers",
          header: "Covers",
          footer: "Sharper covers load the site's larger cover size, about 610 pixels wide instead of 390. Slower on cellular.",
        },
        [
          ToggleRow("sharp-covers", {
            title: "Sharper covers",
            value: getSharpCovers(),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onSharpCoversChange"),
          }),
        ],
      ),
      Section(
        {
          id: "default-filters",
          header: "Default Search Filters",
          footer: "Every search starts with these Show only filters. You can still change them in Filters for one search.",
        },
        [
          SelectRow("default-status", {
            title: "Status",
            value: [getDefaultFilters().status],
            options: STATUS_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onDefaultStatusChange"),
          }),
          SelectRow("default-rating", {
            title: "Rating",
            value: [getDefaultFilters().minRating],
            options: RATING_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onDefaultRatingChange"),
          }),
          SelectRow("default-pages", {
            title: "Pages",
            value: [getDefaultFilters().minPages],
            options: PAGES_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onDefaultPagesChange"),
          }),
        ],
      ),
      Section(
        {
          id: "language",
          header: "Language",
          footer: "Lists and searches show only comics in this language. Comics already in your library still open.",
        },
        [
          SelectRow("language", {
            title: "Language",
            value: [getLanguage()],
            options: LANGUAGES,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onLanguageChange"),
          }),
        ],
      ),
      Section(
        {
          id: "rows",
          header: "Home Rows",
          footer: "Built-in rows picks which of the site's own rows show. Each name below becomes its own row. Separate rows with commas: oral, big tits. Add a sort in brackets: oral (views), frieren (rating); the sorts are newest, oldest, title, views and rating. Join tags with + and drop one with -: oral + big tits - futanari. Series, character and artist names can be partial, like in search.",
        },
        [
          SelectRow("builtin-rows", {
            title: "Built-in rows",
            value: getBuiltinRows(),
            options: BUILTIN_ROWS,
            minItemCount: 0,
            maxItemCount: BUILTIN_ROWS.length,
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onBuiltinRowsChange"),
          }),
          InputRow("rows-tags", {
            title: "Tags",
            value: getRowNames("tag").join(", "),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onTagRowsChange"),
          }),
          InputRow("rows-series", {
            title: "Series",
            value: getRowNames("series").join(", "),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onSeriesRowsChange"),
          }),
          InputRow("rows-characters", {
            title: "Characters",
            value: getRowNames("character").join(", "),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onCharacterRowsChange"),
          }),
          InputRow("rows-artists", {
            title: "Artists",
            value: getRowNames("artist").join(", "),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onArtistRowsChange"),
          }),
        ],
      ),
      Section(
        {
          id: "hidden",
          header: "Hidden",
          footer: "Comics with any of these tags, by any of these artists, or in any of these series are never shown. Separate names with commas, e.g. big tits, ai generated. Artist and series names match from the start, so naruto hides Naruto but not Boruto.",
        },
        [
          InputRow("hidden-tags", {
            title: "Tags",
            value: getHiddenTagsText(),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onHiddenTagsChange"),
          }),
          InputRow("hidden-artists", {
            title: "Artists",
            value: getHiddenArtists().join(", "),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onHiddenArtistsChange"),
          }),
          InputRow("hidden-series", {
            title: "Series",
            value: getHiddenSeries().join(", "),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onHiddenSeriesChange"),
          }),
        ],
      ),
    ];
  }

  async onOriginalsChange(value: boolean): Promise<void> {
    Application.setState(value, ORIGINAL_KEY);
  }

  async onLanguageChange(value: string[]): Promise<void> {
    Application.setState(value[0] ?? "all", LANGUAGE_KEY);
  }

  async onBuiltinRowsChange(value: string[]): Promise<void> {
    Application.setState(value, BUILTIN_ROWS_KEY);
  }

  async onCharacterRowsChange(value: string): Promise<void> {
    Application.setState(value, ROW_KEYS.character);
  }

  async onHiddenArtistsChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_ARTISTS_KEY);
  }

  async onHiddenSeriesChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_SERIES_KEY);
  }

  async onSharpCoversChange(value: boolean): Promise<void> {
    Application.setState(value, SHARP_COVERS_KEY);
  }

  private setDefault(field: "status" | "minRating" | "minPages", value: string): void {
    Application.setState({ ...getDefaultFilters(), [field]: value }, DEFAULT_FILTERS_KEY);
  }

  async onDefaultStatusChange(value: string[]): Promise<void> {
    this.setDefault("status", value[0] ?? "any");
  }

  async onDefaultRatingChange(value: string[]): Promise<void> {
    this.setDefault("minRating", value[0] ?? "0");
  }

  async onDefaultPagesChange(value: string[]): Promise<void> {
    this.setDefault("minPages", value[0] ?? "0");
  }

  async onTagRowsChange(value: string): Promise<void> {
    Application.setState(value, ROW_KEYS.tag);
  }

  async onSeriesRowsChange(value: string): Promise<void> {
    Application.setState(value, ROW_KEYS.series);
  }

  async onArtistRowsChange(value: string): Promise<void> {
    Application.setState(value, ROW_KEYS.artist);
  }

  async onHiddenTagsChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_TAGS_KEY);
  }
}
