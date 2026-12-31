import type { Language } from "../manifest.ts";
import webKo from "../../../web/src/i18n/ko.ts";
import de from "./de.ts";
import en from "./en.ts";
import es from "./es.ts";
import fr from "./fr.ts";
import ja from "./ja.ts";
import ko, { type Catalog } from "./ko.ts";
import pt from "./pt.ts";

export const catalogs: Readonly<Record<Language, Catalog>> = { ko, en, ja, de, fr, pt, es };
export const catalogKeys = Object.keys(ko);
export const webCatalogKeys = Object.keys(webKo);
