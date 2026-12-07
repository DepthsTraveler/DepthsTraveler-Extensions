import { Form, InputRow, Section, ToggleRow } from "@paperback/types";

const HIDDEN_TAGS_KEY = "mp_hidden_tags";
const ORIGINAL_KEY = "mp_original_images";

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

  async onHiddenTagsChange(value: string): Promise<void> {
    Application.setState(value, HIDDEN_TAGS_KEY);
  }
}
