import type { Updates } from "../content/types.ts";
import { sortFinalTags, type FinalTag } from "../git-facts.ts";
import type { Language, PageEntry } from "../manifest.ts";
import { renderHeader, renderSections } from "./blocks.ts";

const platforms: Record<string, string> = { android: "Android", ios: "iOS" };
const timeZone = "Asia/Seoul";

export function updatesPage(language: Language, updates: Updates, tags: readonly FinalTag[], lastmod: string): PageEntry {
  const releases = sortFinalTags(tags);
  const longDate = new Intl.DateTimeFormat(language === "pt" ? "pt-BR" : language, { dateStyle: "long", timeZone });
  const isoDate = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone });
  return {
    address: `/${language}/updates/`,
    kind: "updates",
    language,
    title: updates.title,
    description: updates.description,
    lastmod: releases.length && Date.parse(releases[0].instant) > Date.parse(lastmod) ? releases[0].instant : lastmod,
    body: ({ escape }) => {
      const items = releases.map(({ name, instant }) => {
        const [platform, version] = name.split("/v");
        const date = new Date(instant);
        return `      <li><strong>${escape(`${platforms[platform]} ${version}`)}</strong> <time datetime="${isoDate.format(date)}">${escape(longDate.format(date))}</time></li>`;
      });
      return `${renderHeader(updates.title, updates.description)}
${updates.introduction.map((text) => `    <p>${escape(text)}</p>`).join("\n")}
    <h2>${escape(updates.listHeading)}</h2>
${items.length ? `    <ul class="release-list">\n${items.join("\n")}\n    </ul>` : `    <p class="empty-releases">${escape(updates.empty)}</p>`}
${renderSections(updates.sections)}`;
    },
  };
}
