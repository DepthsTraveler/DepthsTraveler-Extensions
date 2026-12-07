import { Form, InputRow, LabelRow, Section, SelectRow, StepperRow, type ListSectionElement } from "@paperback/types";
import type { SiteId } from "./models";

const HOME_SITES_KEY = "r34_home_sites";
const HIDDEN_TAGS_KEY = "r34_hidden_tags";
const ALBUM_POSTS_KEY = "r34_album_posts";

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
};

const DEFAULT_HOME_SITES: SiteId[] = ["rule34xxx", "e621", "danbooru", "gelbooru", "paheal", "tbib"];
/** Sites that existed when home sites were last saved; sites added since show by default. */
const HOME_SITES_KNOWN_KEY = "r34_home_sites_known";
const SITES_BEFORE_KNOWN_KEY: SiteId[] = ["rule34xxx", "e621", "danbooru", "gelbooru", "paheal"];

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
  override getSections(): ListSectionElement[] {
    return [
      Section(
        {
          id: "home",
          header: "Home Page",
          footer: "rule34.xxx and Gelbooru only show once their API key is added below.",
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
        ],
      ),
      this.keySection(
        "rule34xxx",
        "rule34.xxx: log in, open My Account, then Options, and generate an API key under API Access Credentials. Copy the user ID and key it shows.",
      ),
      this.keySection(
        "gelbooru",
        "Gelbooru: log in, open My Account, then Options, and copy the user ID and API key under API Access Credentials.",
      ),
      Section(
        {
          id: "hidden",
          header: "Hidden Tags",
          footer: "Posts with any of these tags are never shown. Separate tags with spaces.",
        },
        [
          InputRow("hidden-tags", {
            title: "Tags",
            value: getHiddenTagsText(),
            onValueChange: Application.Selector(this as R34SettingsForm, "onHiddenTagsChange"),
          }),
        ],
      ),
      Section(
        {
          id: "albums",
          header: "Albums",
          footer:
            "Searching tags shows an Album entry first. It holds every post under the search, one chapter per month. Each refresh adds new posts, then loads older posts up to this amount, so big tags fill in over several refreshes. Higher amounts make each refresh slower.",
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
        ],
      ),
      Section("about", [
        LabelRow("about", {
          title: "Videos are skipped",
          subtitle: "Paperback can only show images, so video posts don't appear.",
        }),
      ]),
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

  async onHiddenTagsChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_TAGS_KEY);
  }

  async onRule34UserChange(value: string): Promise<void> {
    setCredential("rule34xxx", "user", value);
  }

  async onRule34KeyChange(value: string): Promise<void> {
    setCredential("rule34xxx", "key", value);
  }

  async onGelbooruUserChange(value: string): Promise<void> {
    setCredential("gelbooru", "user", value);
  }

  async onGelbooruKeyChange(value: string): Promise<void> {
    setCredential("gelbooru", "key", value);
  }
}
