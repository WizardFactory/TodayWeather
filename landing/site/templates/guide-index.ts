import type { Guide, GuideIndex } from "../content/types.ts";
import type { Language, PageEntry } from "../manifest.ts";
import { renderHeader } from "./blocks.ts";

export function guideIndexPage(
  language: Language,
  index: GuideIndex,
  guides: Readonly<Record<string, Guide>>,
  lastmod: string,
): PageEntry {
  return {
    address: `/${language}/guide/`,
    kind: "guide-index",
    language,
    title: index.title,
    description: index.description,
    lastmod,
    body: ({ escape }) => {
      const items = Object.entries(guides).map(([topic, { title, summary }]) =>
        `      <li><a href="/${language}/guide/${escape(topic)}/">${escape(title)}</a><p>${escape(summary)}</p></li>`);
      return `${renderHeader(index.title, index.description)}
    <ul class="guide-list">
${items.join("\n")}
    </ul>`;
    },
  };
}
