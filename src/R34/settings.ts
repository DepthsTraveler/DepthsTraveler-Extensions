import {
  ButtonRow,
  Form,
  InputRow,
  LabelRow,
  Section,
  SelectRow,
  StepperRow,
  ToggleRow,
  type ListSectionElement,
} from "@paperback/types";
import { RATING_OPTIONS, SCORE_OPTIONS } from "./filterOptions";
import { clearOneAlbum, clearSavedData, registeredAlbums } from "./savedData";
import type { SiteId } from "./models";

const HOME_SITES_KEY = "r34_home_sites";
const HIDDEN_TAGS_KEY = "r34_hidden_tags";
const ALBUM_POSTS_KEY = "r34_album_posts";
const HOME_ROWS_KEY = "r34_home_rows";
const HOME_SORTS_KEY = "r34_home_sorts";
const HIDDEN_ARTISTS_KEY = "r34_hidden_artists";
const HIDDEN_SERIES_KEY = "r34_hidden_series";
const SHARP_KEY = "r34_sharp_thumbnails";
const HIDE_VARIANTS_KEY = "r34_hide_variants";
const ALBUM_FILTERS_KEY = "r34_album_filters";
const HIDE_SEEN_KEY = "r34_hide_seen";
const ALBUMS_FEED_KEY = "r34_albums_feed";

/** The home row of new posts from your albums. On by default. */
export function getAlbumsFeed(): boolean {
  return (Application.getState(ALBUMS_FEED_KEY) as boolean | undefined) ?? true;
}
const ALBUM_ORDER_KEY = "r34_album_order";

/** Rows and searches skip posts you've opened. On by default. */
export function getHideSeen(): boolean {
  return (Application.getState(HIDE_SEEN_KEY) as boolean | undefined) ?? true;
}

/** Page order inside album chapters. */
export function getAlbumNewestFirst(): boolean {
  return Application.getState(ALBUM_ORDER_KEY) === "newest";
}
export const ALBUM_ORDER_OPTIONS = [
  { id: "oldest", title: "Oldest first" },
  { id: "newest", title: "Newest first" },
];

/** Show only a picture's main version; its variants open as extra pages. On by default. */
export function getHideVariants(): boolean {
  return (Application.getState(HIDE_VARIANTS_KEY) as boolean | undefined) ?? true;
}

/** Albums keep only posts that pass the default search filters. */
export function getAlbumFilters(): boolean {
  return (Application.getState(ALBUM_FILTERS_KEY) as boolean | undefined) ?? false;
}
const DEFAULT_FILTERS_KEY = "r34_default_filters";

export const BUILTIN_SORTS = [
  { id: "score", title: "Popular" },
  { id: "new", title: "Latest" },
  { id: "gif", title: "GIFs" },
  { id: "pools", title: "Pools (e621, Danbooru, yande.re)" },
  { id: "random", title: "Random" },
];

const POPULAR_WINDOW_KEY = "r34_popular_window";
export const POPULAR_WINDOWS = [
  { id: "day", title: "Past day" },
  { id: "week", title: "Past week" },
  { id: "month", title: "Past month" },
  { id: "year", title: "Past year" },
  { id: "all", title: "All time" },
];

/** How far back Popular home rows look. */
export function getPopularWindow(): "day" | "week" | "month" | "year" | "all" {
  const stored = Application.getState(POPULAR_WINDOW_KEY) as string | undefined;
  return (POPULAR_WINDOWS.some((w) => w.id === stored) ? stored : "week") as "day" | "week" | "month" | "year" | "all";
}

/** Which of each site's rows (Popular, Latest, GIFs) show on the home page. */
export function getHomeSorts(): string[] {
  const stored = Application.getState(HOME_SORTS_KEY) as string[] | undefined;
  // Random is new in 2.1.0 and off until chosen.
  return Array.isArray(stored) ? stored : BUILTIN_SORTS.map((s) => s.id).filter((id) => id !== "random");
}

/** Custom home rows as typed, e.g. "e621: dragon (score)". */
export function getHomeRows(): string[] {
  const text = (Application.getState(HOME_ROWS_KEY) as string | undefined) ?? "";
  return text.split(",").map((t) => t.trim()).filter(Boolean);
}

export function getHiddenArtistsText(): string {
  return (Application.getState(HIDDEN_ARTISTS_KEY) as string | undefined) ?? "";
}

export function getHiddenSeriesText(): string {
  return (Application.getState(HIDDEN_SERIES_KEY) as string | undefined) ?? "";
}

/** Thumbnails from the site's mid-size image instead of the small preview. */
export function getSharpThumbnails(): boolean {
  return (Application.getState(SHARP_KEY) as boolean | undefined) ?? false;
}

/** Filters every search starts with. */
export function getDefaultFilters(): { minScore: string; rating: string } {
  const stored = Application.getState(DEFAULT_FILTERS_KEY) as { minScore?: string; rating?: string } | undefined;
  return { minScore: stored?.minScore ?? "0", rating: stored?.rating ?? "any" };
}

/** One album refresh loads up to this many posts, in steps of 500. */
const ALBUM_POSTS_STEP = 500;
export const DEFAULT_ALBUM_POSTS = 3000;
const MAX_ALBUM_POSTS = 20000;

const SITE_NAMES: Record<SiteId, string> = {
  rule34xxx: "rule34.xxx",
  e621: "e621",
  danbooru: "Danbooru",
  gelbooru: "Gelbooru",
  paheal: "rule34.paheal.net",
  tbib: "TBIB",
  yandere: "yande.re",
};

const DEFAULT_HOME_SITES: SiteId[] = ["rule34xxx", "e621", "danbooru", "gelbooru", "paheal", "tbib", "yandere"];
/** Sites that existed when home sites were last saved; sites added since show by default. */
const HOME_SITES_KNOWN_KEY = "r34_home_sites_known";
const SITES_BEFORE_KNOWN_KEY: SiteId[] = ["rule34xxx", "e621", "danbooru", "gelbooru", "paheal"];
/** Saved "known" lists from before yande.re count it as new, so it shows by default. */

/** Orders offered by the row builder, as written in a row: "e621: dragon (score)". */
const ROW_SORTS = [
  { id: "new", title: "Latest" },
  { id: "score", title: "Popular" },
  { id: "gif", title: "GIFs" },
  { id: "random", title: "Random" },
];

/** The site check lives in main.ts (it needs the sites); it registers itself here. */
let siteChecker: (() => Promise<{ name: string; status: string }[]>) | undefined;
export function setSiteChecker(fn: () => Promise<{ name: string; status: string }[]>): void {
  siteChecker = fn;
}

const BACKUP_PREFIX = "R34-BACKUP:";
/** Everything a backup holds. Saved data (albums, caches) isn't settings and stays out. */
const BACKUP_KEYS = [
  "r34_home_sites",
  "r34_home_sites_known",
  "r34_hidden_tags",
  "r34_hidden_artists",
  "r34_hidden_series",
  "r34_album_posts",
  "r34_home_rows",
  "r34_home_sorts",
  "r34_sharp_thumbnails",
  "r34_hide_variants",
  "r34_album_filters",
  "r34_hide_seen",
  "r34_albums_feed",
  "r34_album_order",
  "r34_default_filters",
  "r34_popular_window",
];
const BACKUP_SECURE = ["rule34xxx", "gelbooru"].flatMap((site) => [`r34_${site}_user`, `r34_${site}_key`]);

function makeBackup(withKeys: boolean): string {
  const settings: Record<string, unknown> = {};
  for (const key of BACKUP_KEYS) {
    const value = Application.getState(key);
    if (value !== undefined && value !== null) settings[key] = value;
  }
  const keys: Record<string, string> = {};
  if (withKeys) {
    for (const key of BACKUP_SECURE) {
      const value = Application.getSecureState(key) as string | null;
      if (value) keys[key] = value;
    }
  }
  return BACKUP_PREFIX + JSON.stringify({ v: 1, settings, ...(withKeys ? { keys } : {}) });
}

/** Applies a backup code; returns how many settings it set. */
function restoreBackup(code: string): number {
  const text = code.trim();
  if (!text.startsWith(BACKUP_PREFIX)) throw new Error("That isn't an R34 backup code. It should start with R34-BACKUP:");
  let data: { v?: number; settings?: Record<string, unknown>; keys?: Record<string, unknown> };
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
  for (const [key, value] of Object.entries(data.keys ?? {})) {
    if (!BACKUP_SECURE.includes(key) || typeof value !== "string") continue;
    Application.setSecureState(value, key);
    count++;
  }
  return count;
}

export interface Credentials {
  userId: string;
  apiKey: string;
}

function credentialKey(site: SiteId, field: "user" | "key"): string {
  return `r34_${site}_${field}`;
}

export function getCredentials(site: SiteId): Credentials | undefined {
  const userId = (Application.getSecureState(credentialKey(site, "user")) as string | null) ?? "";
  const apiKey = (Application.getSecureState(credentialKey(site, "key")) as string | null) ?? "";
  return userId.trim() && apiKey.trim() ? { userId: userId.trim(), apiKey: apiKey.trim() } : undefined;
}

function setCredential(site: SiteId, field: "user" | "key", value: string): void {
  // Both sites show the key as "&api_key=...&user_id=..." to copy: pasted
  // into either box, it fills in both.
  const pastedKey = value.match(/api_key=([0-9a-z]+)/i)?.[1];
  const pastedUser = value.match(/user_id=(\d+)/i)?.[1];
  if (pastedKey || pastedUser) {
    if (pastedKey) Application.setSecureState(pastedKey, credentialKey(site, "key"));
    if (pastedUser) Application.setSecureState(pastedUser, credentialKey(site, "user"));
    return;
  }
  Application.setSecureState(value.trim() || null, credentialKey(site, field));
}

export function getHomeSites(): SiteId[] {
  const stored = Application.getState(HOME_SITES_KEY) as SiteId[] | undefined;
  if (!Array.isArray(stored)) return DEFAULT_HOME_SITES;
  const known = (Application.getState(HOME_SITES_KNOWN_KEY) as SiteId[] | undefined) ?? SITES_BEFORE_KNOWN_KEY;
  const added = DEFAULT_HOME_SITES.filter((id) => !known.includes(id) && !stored.includes(id));
  return [...stored, ...added];
}

export function getHiddenTagsText(): string {
  return (Application.getState(HIDDEN_TAGS_KEY) as string | undefined) ?? "";
}

export function getAlbumPosts(): number {
  const stored = Number(Application.getState(ALBUM_POSTS_KEY));
  return stored >= ALBUM_POSTS_STEP && stored <= MAX_ALBUM_POSTS ? stored : DEFAULT_ALBUM_POSTS;
}

export class R34SettingsForm extends Form {
  private checking = false;
  private checkError: string | undefined;

  /** main.ts hands over the site check, so the button works whenever this screen opens. */
  constructor(private readonly checker?: () => Promise<{ name: string; status: string }[]>) {
    super();
  }

  private resetDone = false;
  private newRowSite: SiteId = "rule34xxx";
  private newRowSort = "new";
  private newRowTags = "";
  private rowMessage: string | undefined;
  private siteStatus: { name: string; status: string }[] | undefined;
  private backupKeys = false;
  private backupCode = "";
  private restoreText = "";
  private backupMessage: string | undefined;
  private rebuildPick: string | undefined;
  private rebuilt: string | undefined;

  override getSections(): ListSectionElement[] {
    return [
      Section(
        {
          id: "home",
          header: "Home Page",
          footer: "rule34.xxx and Gelbooru only show once their API key is added below. Your rows: separate rows with commas, and start each with a site and a colon, e.g. e621: dragon -feral (score), danbooru: frieren. Sorts in brackets are new, score and gif; without a site the first one on the home page is used. Popular covers sets how far back Popular rows and (score) rows look; Danbooru only applies it to rows without tags, and rule34.paheal.net has no Popular.",
        },
        [
          SelectRow("home-sites", {
            title: "Sites on the home page",
            value: getHomeSites(),
            minItemCount: 0,
            maxItemCount: DEFAULT_HOME_SITES.length,
            options: DEFAULT_HOME_SITES.map((id) => ({ id, title: SITE_NAMES[id] })),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHomeSitesChange"),
          }),
          SelectRow("home-sorts", {
            title: "Rows for each site",
            value: getHomeSorts(),
            minItemCount: 0,
            maxItemCount: BUILTIN_SORTS.length,
            options: BUILTIN_SORTS,
            onValueChange: Application.Selector(this as R34SettingsForm, "onHomeSortsChange"),
          }),
          SelectRow("popular-window", {
            title: "Popular covers",
            value: [getPopularWindow()],
            minItemCount: 1,
            maxItemCount: 1,
            options: POPULAR_WINDOWS,
            onValueChange: Application.Selector(this as R34SettingsForm, "onPopularWindowChange"),
          }),
          InputRow("home-rows", {
            title: "Your rows",
            value: getHomeRows().join(", "),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHomeRowsChange"),
          }),
        ],
      ),
      this.rowBuilderSection(),
      Section(
        {
          id: "variants",
          header: "Variants",
          footer: "Artists often post several versions of one picture (clothed and nude, censored and uncensored, with and without text). With this on, rows and searches show only the main version, and opening it shows the other versions as extra pages. rule34.paheal.net doesn't link versions.",
        },
        [
          ToggleRow("hide-variants", {
            title: "Show variants as pages",
            value: getHideVariants(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHideVariantsChange"),
          }),
        ],
      ),
      Section(
        {
          id: "seen",
          header: "Seen Posts",
          footer: "With this on, posts you've opened stop showing in home rows and searches. Albums and pools still show everything. Clear saved data resets the list.",
        },
        [
          ToggleRow("hide-seen", {
            title: "Hide posts I've opened",
            value: getHideSeen(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHideSeenChange"),
          }),
        ],
      ),
      Section(
        {
          id: "thumbnails",
          header: "Thumbnails",
          footer: "Sharper thumbnails load each post's mid-size image (about 850 pixels) instead of the small preview. Slower on cellular. rule34.paheal.net has no mid-size image and keeps its preview.",
        },
        [
          ToggleRow("sharp", {
            title: "Sharper thumbnails",
            value: getSharpThumbnails(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onSharpChange"),
          }),
        ],
      ),
      Section(
        {
          id: "default-filters",
          header: "Default Search Filters",
          footer: "Every search starts with these. You can still change them in Filters for one search. With Albums use these on, albums keep only posts that pass them; changing them starts each album over on its next refresh.",
        },
        [
          SelectRow("default-score", {
            title: "Score",
            value: [getDefaultFilters().minScore],
            options: SCORE_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as R34SettingsForm, "onDefaultScoreChange"),
          }),
          SelectRow("default-rating", {
            title: "Rating",
            value: [getDefaultFilters().rating],
            options: RATING_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as R34SettingsForm, "onDefaultRatingChange"),
          }),
          ToggleRow("album-filters", {
            title: "Albums use these",
            value: getAlbumFilters(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onAlbumFiltersChange"),
          }),
        ],
      ),
      this.keySection(
        "rule34xxx",
        "rule34.xxx: log in, open My Account, then Options, and generate an API key under API Access Credentials. You can paste the whole &api_key=...&user_id=... line it shows into either box; both fill in.",
      ),
      this.keySection(
        "gelbooru",
        "Gelbooru: log in, open My Account, then Options, and copy the line under API Access Credentials. You can paste the whole &api_key=...&user_id=... line into either box; both fill in.",
      ),
      Section(
        {
          id: "hidden",
          header: "Hidden",
          footer: "Posts with any of these tags, by any of these artists, or from any of these series are never shown. Separate names with spaces and write them as the sites do, with underscores: ai_generated, sonic_the_hedgehog.",
        },
        [
          InputRow("hidden-tags", {
            title: "Tags",
            value: getHiddenTagsText(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHiddenTagsChange"),
          }),
          InputRow("hidden-artists", {
            title: "Artists",
            value: getHiddenArtistsText(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHiddenArtistsChange"),
          }),
          InputRow("hidden-series", {
            title: "Series",
            value: getHiddenSeriesText(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHiddenSeriesChange"),
          }),
        ],
      ),
      Section(
        {
          id: "albums",
          header: "Albums",
          footer:
            "New posts row on home shows the newest posts from albums you've opened, as of their last refresh. Searching tags shows an Album entry first. It holds every post under the search, one chapter per month, plus a Best of chapter with its 100 highest-scored posts (not on rule34.paheal.net). Each refresh adds new posts, then loads older posts up to this amount, so big tags fill in over several refreshes. Higher amounts make each refresh slower. Page order sets the order of posts inside each month.",
        },
        [
          StepperRow("album-posts", {
            title: "Posts loaded per refresh",
            subtitle: `Up to ${String(getAlbumPosts()).replace(/\B(?=(\d{3})+$)/g, ",")} posts`,
            value: getAlbumPosts(),
            minValue: ALBUM_POSTS_STEP,
            maxValue: MAX_ALBUM_POSTS,
            stepValue: ALBUM_POSTS_STEP,
            loopOver: false,
            onValueChange: Application.Selector(this as R34SettingsForm, "onAlbumPostsChange"),
          }),
          ToggleRow("albums-feed", {
            title: "New posts row on home",
            value: getAlbumsFeed(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onAlbumsFeedChange"),
          }),
          SelectRow("album-order", {
            title: "Page order",
            value: [getAlbumNewestFirst() ? "newest" : "oldest"],
            options: ALBUM_ORDER_OPTIONS,
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as R34SettingsForm, "onAlbumOrderChange"),
          }),
        ],
      ),
      Section("about", [
        LabelRow("about", {
          title: "Videos are skipped",
          subtitle: "Paperback can only show images, so video posts don't appear.",
        }),
      ]),
      Section(
        {
          id: "reset",
          header: "Saved Data",
          footer: this.resetDone
            ? "Cleared. Albums start over on their next refresh, and yande.re's tag list downloads again the next time it's needed."
            : "Clears what the extension has saved to work faster: pool checks, yande.re's tag list, Popular time-window markers and album progress. Your settings and API keys stay.",
        },
        [
          ButtonRow("reset", {
            title: "Clear saved data",
            onSelect: Application.Selector(this as R34SettingsForm, "onReset"),
          }),
        ],
      ),
      ...this.rebuildSection(),
      this.statusSection(),
      this.backupSection(),
    ];
  }

  private keySection(site: "rule34xxx" | "gelbooru", footer: string): ListSectionElement {
    const saved = getCredentials(site);
    return Section({ id: `${site}-keys`, header: `${SITE_NAMES[site]} API Key`, footer }, [
      InputRow(`${site}-user`, {
        title: "User ID",
        value: saved?.userId ?? "",
        onValueChange: Application.Selector(
          this as R34SettingsForm,
          site === "rule34xxx" ? "onRule34UserChange" : "onGelbooruUserChange",
        ),
      }),
      InputRow(`${site}-key`, {
        title: "API key",
        value: saved?.apiKey ?? "",
        isSecureEntry: true,
        onValueChange: Application.Selector(
          this as R34SettingsForm,
          site === "rule34xxx" ? "onRule34KeyChange" : "onGelbooruKeyChange",
        ),
      }),
    ]);
  }

  async onHomeSitesChange(value: string[]): Promise<void> {
    Application.setState(value, HOME_SITES_KEY);
    Application.setState(DEFAULT_HOME_SITES, HOME_SITES_KNOWN_KEY);
  }

  async onAlbumPostsChange(value: number): Promise<void> {
    Application.setState(value, ALBUM_POSTS_KEY);
    this.reloadForm();
  }

  async onHideVariantsChange(value: boolean): Promise<void> {
    Application.setState(value, HIDE_VARIANTS_KEY);
  }

  async onHideSeenChange(value: boolean): Promise<void> {
    Application.setState(value, HIDE_SEEN_KEY);
  }

  async onAlbumOrderChange(value: string[]): Promise<void> {
    Application.setState(value[0] ?? "oldest", ALBUM_ORDER_KEY);
    this.reloadForm();
  }

  async onAlbumFiltersChange(value: boolean): Promise<void> {
    Application.setState(value, ALBUM_FILTERS_KEY);
  }

  private rebuildSection(): ListSectionElement[] {
    const albums = registeredAlbums().filter((a) => !a.id.includes("@")).slice(0, 60);
    if (!albums.length) return [];
    const pick = albums.some((a) => a.id === this.rebuildPick) ? this.rebuildPick! : albums[0]!.id;
    return [
      Section(
        {
          id: "rebuild",
          header: "Rebuild an Album",
          footer: this.rebuilt
            ? `${this.rebuilt} was cleared. It loads again from the newest posts on its next refresh.`
            : "Deletes one album's saved posts so it loads again from the start on its next refresh. Other albums stay as they are.",
        },
        [
          SelectRow("rebuild-pick", {
            title: "Album",
            value: [pick],
            options: albums.map((a) => ({ id: a.id, title: a.title })),
            minItemCount: 1,
            maxItemCount: 1,
            onValueChange: Application.Selector(this as R34SettingsForm, "onRebuildPick"),
          }),
          ButtonRow("rebuild", {
            title: "Rebuild this album",
            onSelect: Application.Selector(this as R34SettingsForm, "onRebuild"),
          }),
        ],
      ),
    ];
  }

  // Row builder ------------------------------------------------------------

  private rowBuilderSection(): ListSectionElement {
    const rows = getHomeRows();
    return Section(
      {
        id: "row-builder",
        header: "Add a Home Row",
        footer:
          this.rowMessage ??
          "Pick a site and order, type the tags (space between tags, - in front to leave one out), then tap Add row. Uncheck a row under Current rows to remove it. If a site has no such order (GIFs on yande.re, Popular on rule34.paheal.net), the row shows Latest.",
      },
      [
        SelectRow("row-site", {
          title: "Site",
          value: [this.newRowSite],
          options: DEFAULT_HOME_SITES.map((id) => ({ id, title: SITE_NAMES[id] })),
          minItemCount: 1,
          maxItemCount: 1,
          onValueChange: Application.Selector(this as R34SettingsForm, "onRowSite"),
        }),
        SelectRow("row-sort", {
          title: "Order",
          value: [this.newRowSort],
          options: ROW_SORTS,
          minItemCount: 1,
          maxItemCount: 1,
          onValueChange: Application.Selector(this as R34SettingsForm, "onRowSort"),
        }),
        InputRow("row-tags", {
          title: "Tags",
          value: this.newRowTags,
          onValueChange: Application.Selector(this as R34SettingsForm, "onRowTags"),
        }),
        ButtonRow("row-add", {
          title: "Add row",
          onSelect: Application.Selector(this as R34SettingsForm, "onRowAdd"),
        }),
        ...(rows.length
          ? [
              SelectRow("row-current", {
                title: "Current rows",
                value: rows,
                options: rows.map((r) => ({ id: r, title: r })),
                minItemCount: 0,
                maxItemCount: rows.length,
                onValueChange: Application.Selector(this as R34SettingsForm, "onRowsKept"),
              }),
            ]
          : []),
      ],
    );
  }

  async onRowSite(value: string[]): Promise<void> {
    this.newRowSite = (value[0] as SiteId) ?? "rule34xxx";
    this.reloadForm();
  }

  async onRowSort(value: string[]): Promise<void> {
    this.newRowSort = value[0] ?? "new";
    this.reloadForm();
  }

  async onRowTags(value: string): Promise<void> {
    this.newRowTags = value;
  }

  async onRowAdd(): Promise<void> {
    // Commas separate rows, so they can't be in tags.
    const tags = this.newRowTags.replace(/,/g, " ").trim().split(/\s+/).filter(Boolean).join(" ");
    if (!tags) {
      this.rowMessage = "Type at least one tag first.";
    } else {
      const row = `${this.newRowSite}: ${tags} (${this.newRowSort})`;
      const rows = getHomeRows();
      if (rows.includes(row)) {
        this.rowMessage = `${row} is already a row.`;
      } else {
        Application.setState([...rows, row].join(", "), HOME_ROWS_KEY);
        this.rowMessage = `Added ${row}. It shows on the home page next time it loads.`;
        this.newRowTags = "";
      }
    }
    this.reloadForm();
  }

  async onRowsKept(value: string[]): Promise<void> {
    Application.setState(value.join(", "), HOME_ROWS_KEY);
    this.rowMessage = undefined;
    this.reloadForm();
  }

  // Site status ------------------------------------------------------------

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
              ? `${this.siteStatus.map((row) => `${row.name}: ${row.status}`).join("\n")}\n\nChecked just now. Not responding usually means the site is down or busy; try again later.`
              : "Tests each site once and shows whether it works, needs a key, rejected your key, or isn't responding.",
      },
      [
        ButtonRow("status-check", {
          title: this.checking ? "Checking…" : this.siteStatus ? "Check again" : "Check sites",
          onSelect: Application.Selector(this as R34SettingsForm, "onCheckSites"),
        }),
      ],
    );
  }

  async onCheckSites(): Promise<void> {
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
          "Make backup code puts your settings (sites, rows, hidden tags, filters, album options) in the Code box as text: select it and copy it somewhere safe. To restore, paste a code into Restore from and tap Restore. API keys are left out unless Include API keys is on; anyone with that code can use your keys.",
      },
      [
        ToggleRow("backup-keys", {
          title: "Include API keys",
          value: this.backupKeys,
          onValueChange: Application.Selector(this as R34SettingsForm, "onBackupKeys"),
        }),
        ButtonRow("backup-make", {
          title: "Make backup code",
          onSelect: Application.Selector(this as R34SettingsForm, "onBackupMake"),
        }),
        InputRow("backup-code", {
          title: "Code",
          value: this.backupCode,
          onValueChange: Application.Selector(this as R34SettingsForm, "onBackupCodeEdit"),
        }),
        InputRow("backup-restore", {
          title: "Restore from",
          value: this.restoreText,
          onValueChange: Application.Selector(this as R34SettingsForm, "onRestoreText"),
        }),
        ButtonRow("backup-apply", {
          title: "Restore",
          onSelect: Application.Selector(this as R34SettingsForm, "onRestore"),
        }),
      ],
    );
  }

  async onBackupKeys(value: boolean): Promise<void> {
    this.backupKeys = value;
    this.backupCode = "";
  }

  async onBackupMake(): Promise<void> {
    this.backupCode = makeBackup(this.backupKeys);
    this.backupMessage = `Code made${this.backupKeys ? " with your API keys" : ""}. Select the Code box text and copy it.`;
    this.reloadForm();
  }

  async onBackupCodeEdit(value: string): Promise<void> {
    // The code box is for copying; edits aren't saved anywhere.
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

  async onRebuildPick(value: string[]): Promise<void> {
    this.rebuildPick = value[0];
    this.rebuilt = undefined;
    this.reloadForm();
  }

  async onRebuild(): Promise<void> {
    const albums = registeredAlbums().filter((a) => !a.id.includes("@"));
    const target = albums.find((a) => a.id === this.rebuildPick) ?? albums[0];
    if (!target) return;
    clearOneAlbum(target.id);
    this.rebuilt = target.title;
    this.reloadForm();
  }

  async onAlbumsFeedChange(value: boolean): Promise<void> {
    Application.setState(value, ALBUMS_FEED_KEY);
  }

  async onReset(): Promise<void> {
    clearSavedData();
    this.resetDone = true;
    this.reloadForm();
  }

  async onHomeSortsChange(value: string[]): Promise<void> {
    Application.setState(value, HOME_SORTS_KEY);
  }

  async onPopularWindowChange(value: string[]): Promise<void> {
    Application.setState(value[0] ?? "week", POPULAR_WINDOW_KEY);
  }

  async onHomeRowsChange(value: string): Promise<void> {
    Application.setState(value, HOME_ROWS_KEY);
  }

  async onSharpChange(value: boolean): Promise<void> {
    Application.setState(value, SHARP_KEY);
  }

  async onHiddenArtistsChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_ARTISTS_KEY);
  }

  async onHiddenSeriesChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_SERIES_KEY);
  }

  async onDefaultScoreChange(value: string[]): Promise<void> {
    Application.setState({ ...getDefaultFilters(), minScore: value[0] ?? "0" }, DEFAULT_FILTERS_KEY);
  }

  async onDefaultRatingChange(value: string[]): Promise<void> {
    Application.setState({ ...getDefaultFilters(), rating: value[0] ?? "any" }, DEFAULT_FILTERS_KEY);
  }

  async onHiddenTagsChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_TAGS_KEY);
  }

  async onRule34UserChange(value: string): Promise<void> {
    setCredential("rule34xxx", "user", value);
    // A pasted line filled both boxes: show them.
    if (/api_key=|user_id=/i.test(value)) this.reloadForm();
  }

  async onRule34KeyChange(value: string): Promise<void> {
    setCredential("rule34xxx", "key", value);
    // A pasted line filled both boxes: show them.
    if (/api_key=|user_id=/i.test(value)) this.reloadForm();
  }

  async onGelbooruUserChange(value: string): Promise<void> {
    setCredential("gelbooru", "user", value);
    // A pasted line filled both boxes: show them.
    if (/api_key=|user_id=/i.test(value)) this.reloadForm();
  }

  async onGelbooruKeyChange(value: string): Promise<void> {
    setCredential("gelbooru", "key", value);
    // A pasted line filled both boxes: show them.
    if (/api_key=|user_id=/i.test(value)) this.reloadForm();
  }
}
