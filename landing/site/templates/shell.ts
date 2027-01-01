import { catalogs } from "../catalogs/index.ts";
import type { Catalog } from "../catalogs/ko.ts";
import {
  findSection,
  hreflangVersions,
  siteOrigin,
  type CityMain,
  type Language,
  type ManifestPage,
  type SiteManifest,
} from "../manifest.ts";
import { escapeHtml as escape } from "./escape.ts";

const sections = [
  ["city-index", "sectionWeather"],
  ["guide-index", "sectionGuides"],
  ["help", "sectionHelp"],
  ["about", "sectionAbout"],
  ["updates", "sectionUpdates"],
] as const;

export function homeAddress(language: Language, manifest: SiteManifest): string {
  return language === "ko" ? "/" : (findSection(manifest, language, "city-index")?.address ?? "/");
}

export function renderShell(
  page: ManifestPage,
  manifest: SiteManifest,
  catalog: Catalog,
  stylesheetAddress: string,
  body: string,
  main?: CityMain,
  structuredData: readonly string[] = [],
): string {
  const { address, language, kind, title, description } = page;
  const home = homeAddress(language, manifest);
  const policySuffix = language === "ko" ? "" : `.${language}`;
  const operator = escape(catalog.operatorName);
  const footerOperator = language === "ko" ? operator : `<span lang="ko">${operator}</span>`;
  const sectionLinks = sections.flatMap(([section, key]) => {
    const target = findSection(manifest, language, section);
    if (!target) return [];
    const current = target.address === address ? ' aria-current="page"' : "";
    return [`<a${current} href="${escape(target.address)}">${escape(catalog[key])}</a>`];
  });
  const languageLinks = page.alternates.map((version) =>
    `<a lang="${escape(version.language)}" href="${escape(version.address)}">${escape(catalogs[version.language].languageName)}</a>`,
  );
  const alternates = hreflangVersions(page).map((version) =>
    `  <link rel="alternate" hreflang="${escape(version.language)}" href="${escape(siteOrigin + version.address)}">\n`,
  ).join("");

  return `<!doctype html>
<html lang="${escape(language)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)}</title>
  <meta name="description" content="${escape(description)}">
  <link rel="canonical" href="${escape(siteOrigin + address)}">
  <link rel="stylesheet" href="${escape(stylesheetAddress)}">
${alternates}${structuredData.map((block) => `  ${block}\n`).join("")}${kind === "not-found" ? '  <meta name="robots" content="noindex">\n' : ""}</head>
<body>
  <a class="skip-link" href="#main">${escape(catalog.skipToContent)}</a>
  <header class="site-header">
    <div class="site-inner header-inner">
      <a class="brand" href="${escape(home)}">${escape(catalog.brandName)}</a>
${sectionLinks.length ? `      <nav aria-label="${escape(catalog.sectionNavigation)}">${sectionLinks.join("")}</nav>\n` : ""}    </div>
${languageLinks.length ? `    <nav class="site-inner language-navigation" aria-label="${escape(catalog.languageNavigation)}">${languageLinks.join("")}</nav>\n` : ""}  </header>
  <main id="main" class="site-inner site-main"${main ? ` data-air-source="${escape(main.airSource)}" data-request="${escape(main.request)}"` : ""}>
${body}
  </main>
  <footer class="site-footer">
    <div class="site-inner footer-inner">
      <p>${footerOperator} · ${escape(catalog.productTeam)}<br>
      <a href="mailto:todayweather@wizardfactory.net">todayweather@wizardfactory.net</a></p>
      <nav aria-label="${escape(catalog.policyNavigation)}">
        <a href="/mobile/privacy${escape(policySuffix)}.html">${escape(catalog.privacyPolicy)}</a>
        <a href="/mobile/terms${escape(policySuffix)}.html">${escape(catalog.termsOfUse)}</a>
        <a href="/mobile/support${escape(policySuffix)}.html">${escape(catalog.customerSupport)}</a>
      </nav>
    </div>
  </footer>
</body>
</html>
`;
}
