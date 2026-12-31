import type webKo from "../../../web/src/i18n/ko.ts";
import type { SourceId } from "./sources.ts";

export type WebCatalog = Readonly<Record<keyof typeof webKo, string>>;

export interface Table {
  caption: string;
  head: string[];
  /** The first cell of a row is its heading. */
  rows: string[][];
}

/** A string is a paragraph. */
export type Block = string | { list: string[] } | { steps: string[] } | { table: Table };

export interface Section {
  heading: string;
  blocks: Block[];
}

export interface Source {
  id: SourceId;
  /** The linked name of the page or data set. */
  name: string;
  /** What this page takes from it. */
  use?: string;
}

export interface Guide {
  title: string;
  /** Also the text on the guide index and the page description. */
  summary: string;
  sections: Section[];
  sources: Source[];
}

export interface GuideIndex {
  title: string;
  description: string;
}

export interface Help {
  description: string;
  /** Says that the instructions below are for the WebApp. */
  introduction: string;
  openWebApp: string;
  /** Separates what this website shows from what the WebApp shows. */
  siteNote: string;
  aboutLink: string;
}

export interface About {
  title: string;
  description: string;
  introduction: string[];
  operatorHeading: string;
  operatorLabel: string;
  emailLabel: string;
  operatorText: string[];
  sections: Section[];
  creditsHeading: string;
  creditsText: string[];
  credits: Source[];
  creditsNote: string;
}

export interface Updates {
  title: string;
  description: string;
  introduction: string[];
  listHeading: string;
  empty: string;
  sections: Section[];
}
