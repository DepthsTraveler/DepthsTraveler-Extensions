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
      this.rowBuilderSection(),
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
      this.statusSection(),
      this.backupSection(),
    ];
  }

  // Row builder ------------------------------------------------------------

  private rowBuilderSection(): ListSectionElement {
    const current = ROW_KINDS.flatMap((kind) =>
      getRowNames(kind.id).map((text) => ({ id: `${kind.id}|${text}`, title: `${kind.title}: ${text}` })),
    );
    return Section(
      {
        id: "row-builder",
        header: "Add a Home Row",
        footer:
          this.rowMessage ??
          "Pick what the row follows and its order, type the name, then tap Add row. Names can be partial, like in search; for tags, join with + and leave one out with -: oral + big tits - futanari. Uncheck a row under Current rows to remove it.",
      },
      [
        SelectRow("row-kind", {
          title: "Row of",
          value: [this.newRowKind],
          options: ROW_KINDS,
          minItemCount: 1,
          maxItemCount: 1,
          onValueChange: Application.Selector(this as MultpornSettingsForm, "onRowKind"),
        }),
        SelectRow("row-order", {
          title: "Order",
          value: [this.newRowOrder],
          options: ROW_ORDERS,
          minItemCount: 1,
          maxItemCount: 1,
          onValueChange: Application.Selector(this as MultpornSettingsForm, "onRowOrder"),
        }),
        InputRow("row-name", {
          title: "Name",
          value: this.newRowName,
          onValueChange: Application.Selector(this as MultpornSettingsForm, "onRowName"),
        }),
        ButtonRow("row-add", {
          title: "Add row",
          onSelect: Application.Selector(this as MultpornSettingsForm, "onRowAdd"),
        }),
        ...(current.length
          ? [
              SelectRow("row-current", {
                title: "Current rows",
                value: current.map((r) => r.id),
                options: current,
                minItemCount: 0,
                maxItemCount: current.length,
                onValueChange: Application.Selector(this as MultpornSettingsForm, "onRowsKept"),
              }),
            ]
          : []),
      ],
    );
  }

  async onRowKind(value: string[]): Promise<void> {
    this.newRowKind = (value[0] as RowKind) ?? "tag";
    this.reloadForm();
  }

  async onRowOrder(value: string[]): Promise<void> {
    this.newRowOrder = value[0] ?? "newest";
    this.reloadForm();
  }

  async onRowName(value: string): Promise<void> {
    this.newRowName = value;
  }

  async onRowAdd(): Promise<void> {
    // Commas separate rows, as in the typed lists: each name becomes a row.
    // Brackets hold the order, so they can't be in a name.
    const names = this.newRowName
      .split(",")
      .map((n) => n.replace(/[()]/g, " ").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const kindTitle = ROW_KINDS.find((k) => k.id === this.newRowKind)?.title ?? "Tag";
    if (!names.length) {
      this.rowMessage = "Type a name first.";
      this.reloadForm();
      return;
    }
    const rows = getRowNames(this.newRowKind);
    const added: string[] = [];
    const skipped: string[] = [];
    for (const name of names) {
      const row = this.newRowOrder === "newest" ? name : `${name} (${this.newRowOrder})`;
      if ([...rows, ...added].some((r) => r.toLowerCase() === row.toLowerCase())) skipped.push(row);
      else added.push(row);
    }
    if (added.length) Application.setState([...rows, ...added].join(", "), ROW_KEYS[this.newRowKind]);
    this.rowMessage = [
      added.length ? `Added ${added.map((r) => `${kindTitle}: ${r}`).join(", ")}. New rows show on the home page next time it loads.` : "",
      skipped.length ? `Already rows: ${skipped.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    if (added.length) this.newRowName = "";
    this.reloadForm();
  }

  async onRowsKept(value: string[]): Promise<void> {
    for (const kind of ROW_KINDS) {
      const kept = value.filter((v) => v.startsWith(`${kind.id}|`)).map((v) => v.slice(kind.id.length + 1));
      Application.setState(kept.join(", "), ROW_KEYS[kind.id]);
    }
    this.rowMessage = undefined;
    this.reloadForm();
  }

  // Site check -------------------------------------------------------------

  private statusSection(): ListSectionElement {
    return Section(
      {
        id: "status",
        header: "Site Status",
        footer: this.checking
          ? "Checking… this takes up to 15 seconds."
          : this.checkError
            ? this.checkError
            : this.siteStatus
              ? `${this.siteStatus.map((row) => `${row.name}: ${row.status}`).join("\n")}\n\nChecked just now. A Cloudflare check means multporn.net wants you to prove you're a person: open any comic and Paperback shows the check.`
              : "Loads the New list and one comic's pages to see whether multporn.net is working.",
      },
      [
        ButtonRow("status-check", {
          title: this.checking ? "Checking…" : this.siteStatus ? "Check again" : "Check site",
          onSelect: Application.Selector(this as MultpornSettingsForm, "onCheckSite"),
        }),
      ],
    );
  }

  async onCheckSite(): Promise<void> {
    // Show that it started right away; the answers can take up to 15 seconds.
    this.checking = true;
    this.siteStatus = undefined;
    this.checkError = undefined;
    this.reloadForm();
    const run = this.checker ?? siteChecker;
    try {
      if (!run) throw new Error("the check isn't available; close settings and open them again");
      this.siteStatus = await run();
    } catch (e) {
      this.checkError = `The check failed: ${(e as Error).message}`;
    }
    this.checking = false;
    this.reloadForm();
  }

  // Backup -----------------------------------------------------------------

  private backupSection(): ListSectionElement {
    return Section(
      {
        id: "backup",
        header: "Backup",
        footer:
          this.backupMessage ??
          "Make backup code puts your settings (language, rows, hidden tags, artists and series, filters, cover and image options) in the Code box as text: select it and copy it somewhere safe. To restore, paste a code into Restore from and tap Restore.",
      },
      [
        ButtonRow("backup-make", {
          title: "Make backup code",
          onSelect: Application.Selector(this as MultpornSettingsForm, "onBackupMake"),
        }),
        InputRow("backup-code", {
          title: "Code",
          value: this.backupCode,
          onValueChange: Application.Selector(this as MultpornSettingsForm, "onBackupCodeEdit"),
        }),
        InputRow("backup-restore", {
          title: "Restore from",
          value: this.restoreText,
          onValueChange: Application.Selector(this as MultpornSettingsForm, "onRestoreText"),
        }),
        ButtonRow("backup-apply", {
          title: "Restore",
          onSelect: Application.Selector(this as MultpornSettingsForm, "onRestore"),
        }),
      ],
    );
  }

  async onBackupMake(): Promise<void> {
    this.backupCode = makeBackup();
    this.backupMessage = "Code made. Select the Code box text and copy it.";
    this.reloadForm();
  }

  async onBackupCodeEdit(value: string): Promise<void> {
    this.backupCode = value;
  }

  async onRestoreText(value: string): Promise<void> {
    this.restoreText = value;
  }

  async onRestore(): Promise<void> {
    try {
      const count = restoreBackup(this.restoreText);
      this.backupMessage = `Restored ${count} setting${count === 1 ? "" : "s"}.`;
      this.restoreText = "";
    } catch (e) {
      this.backupMessage = (e as Error).message;
    }
    this.reloadForm();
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
