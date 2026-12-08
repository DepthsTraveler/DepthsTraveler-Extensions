import { ButtonRow, Form, InputRow, type ListSectionElement, Section, SelectRow, ToggleRow } from "@paperback/types";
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
  { id: "pictures", title: "Pictures" },
  { id: "hentai", title: "Hentai Pictures" },
  { id: "gif", title: "GIFs" },
  { id: "authors", title: "Artist Albums" },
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

/** Orders a custom row can use, as written after its name: "oral (views)". */
const ROW_ORDERS = [
  { id: "newest", title: "Newest" },
  { id: "oldest", title: "Oldest" },
  { id: "title", title: "A to Z" },
  { id: "views", title: "Most viewed" },
  { id: "rating", title: "Top rated" },
];
const ROW_KINDS: { id: RowKind; title: string }[] = [
  { id: "tag", title: "Tag" },
  { id: "series", title: "Series" },
  { id: "character", title: "Character" },
  { id: "artist", title: "Artist" },
];

/** The site check lives in main.ts; it registers itself here. */
let siteChecker: (() => Promise<{ name: string; status: string }[]>) | undefined;
export function setSiteChecker(fn: () => Promise<{ name: string; status: string }[]>): void {
  siteChecker = fn;
}

const BACKUP_PREFIX = "MULTPORN-BACKUP:";
/** Every setting. The comic cache is saved data, not a setting, and stays out. */
const BACKUP_KEYS = [
  HIDDEN_TAGS_KEY,
  ORIGINAL_KEY,
  LANGUAGE_KEY,
  BUILTIN_ROWS_KEY,
  ...Object.values(ROW_KEYS),
  HIDDEN_ARTISTS_KEY,
  HIDDEN_SERIES_KEY,
  SHARP_COVERS_KEY,
  DEFAULT_FILTERS_KEY,
];

function makeBackup(): string {
  const settings: Record<string, unknown> = {};
  for (const key of BACKUP_KEYS) {
    const value = Application.getState(key);
    if (value !== undefined && value !== null) settings[key] = value;
  }
  return BACKUP_PREFIX + JSON.stringify({ v: 1, settings });
}

/** Applies a backup code; returns how many settings it set. */
function restoreBackup(code: string): number {
  const text = code.trim();
  if (!text.startsWith(BACKUP_PREFIX)) {
    throw new Error("That isn't a Multporn backup code. It should start with MULTPORN-BACKUP:");
  }
  let data: { settings?: Record<string, unknown> };
  try {
    data = JSON.parse(text.slice(BACKUP_PREFIX.length));
  } catch {
    throw new Error("The backup code is cut off or changed. Copy the whole code and try again.");
  }
  let count = 0;
  for (const [key, value] of Object.entries(data.settings ?? {})) {
    if (!BACKUP_KEYS.includes(key)) continue;
    Application.setState(value as never, key);
    count++;
  }
  return count;
}

export class MultpornSettingsForm extends Form {
  private checking = false;
  private checkError: string | undefined;

  /** main.ts hands over the site check, so the button works whenever this screen opens. */
  constructor(private readonly checker?: () => Promise<{ name: string; status: string }[]>) {
    super();
  }

  private newRowKind: RowKind = "tag";
  private newRowOrder = "newest";
  private newRowName = "";
  private rowMessage: string | undefined;
  private siteStatus: { name: string; status: string }[] | undefined;
  private backupCode = "";
  private restoreText = "";
  private backupMessage: string | undefined;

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
