export interface MarketingPage {
  readonly address: string;
  /** The checked-in file. */
  readonly source: string;
  /** The key of its public object. */
  readonly key: string;
}
export type Form = "linked" | "unlinked";
export const MARKETING_PAGES: readonly MarketingPage[];
export function linkPage(html: string, address: string): string;
export function linkedPages(read: (path: string) => string): Map<string, string>;
export function documentForm(html: string, address: string): Form;
export function packageForm(documents: ReadonlyMap<string, string>): Form;
