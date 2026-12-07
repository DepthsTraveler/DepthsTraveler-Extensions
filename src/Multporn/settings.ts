import { Form, InputRow, Section, SelectRow, ToggleRow } from "@paperback/types";
import { LANGUAGES } from "./language";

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
const ROW_KEYS = { tag: "mp_rows_tags", series: "mp_rows_series", artist: "mp_rows_artists" } as const;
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
          footer: "Built-in rows picks which of the site's own rows show. Each name below becomes its own row, newest first. Separate names with commas, e.g. oral, big tits. Series and artist names can be partial, like in search.",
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
          header: "Hidden Tags",
          footer: "Comics with any of these tags are never shown. Separate tags with commas, e.g. big tits, ai generated.",
        },
        [
          InputRow("hidden-tags", {
            title: "Tags",
            value: getHiddenTagsText(),
            onValueChange: Application.Selector(this as MultpornSettingsForm, "onHiddenTagsChange"),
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
