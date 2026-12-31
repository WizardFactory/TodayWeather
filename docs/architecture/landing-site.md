# Landing site build and routing

How `https://todayweather.ai` gets its generated pages, its sitemap and its page
routes. The three Korean marketing pages (`/`, `/ko/compare/`, `/ko/widget/`) are
hand-written and released by hand. The city, guide, help, about and updates pages
in seven languages are built from source (#3452).

[Open the diagram](diagrams/landing-site.html) ([JSON source](diagrams/landing-site.json)).

**Status on 2027-01-01.** The build, the checks and the routing function are in the
repository. No generated page is public. The hourly publisher (SC-4) doesn't exist
yet, and the function version with the new rule isn't deployed. Statements below
about publishing and the public edge describe the
[specification](../../specs/issue-3452.md) and the
[runbook](../operations/landing-deploy.md), not an observation.

## Build

[`buildSite`](../../landing/site/build.ts) turns its inputs into a tree of files in
memory. It opens no connection and reads no file, so the same inputs give the same
bytes. The callers read the files:

| Input | Source |
| --- | --- |
| City answers | Weather per city. `npm run build:site` has none, so it makes empty city indexes and no city page |
| Texts | [`content/`](../../landing/site/content), the site [`catalogs/`](../../landing/site/catalogs) and the WebApp's `web/src/i18n/` |
| Dates | [Git history and release tags](../../landing/site/git-facts.ts) |
| Marketing pages | The text of [`landing/root/sitemap.xml`](../../landing/root/sitemap.xml) |
| Styles | Design tokens and [`site.css`](../../landing/site/styles/site.css) |

The page providers give entries, and [`createManifest`](../../landing/site/manifest.ts)
makes one list of pages from them. Navigation, language links, canonical addresses,
the sitemap and the breadcrumbs all read that list. A city without an answer is
therefore missing from its index, the sitemap and every link in the same build.

### Sitemap

[`sitemapEntries`](../../landing/site/sitemap.ts) gives the one list of sitemap
addresses: the marketing pages and every page of the manifest except the not-found
page. The build and the tree check both use it, and the live check of SC-4 is
meant to use it too. With 62 cities that is 156 addresses.

- A marketing page has its address only. Its release date isn't known to the build.
- A city index has no `lastmod`, because its links depend on the run.
- Every other page has the `lastmod` of the manifest: observation time for a city,
  last change of its sources for the rest.
- A page with other language versions lists them all, and `x-default`.

The module needs no packages and refuses XML that a sitemap of this site doesn't
use, so a damaged list of marketing pages stops the build.

### Structured data

[`structuredData`](../../landing/site/structured-data.ts) describes what the page
already shows:

| Page | JSON-LD |
| --- | --- |
| City, guide, about, updates | `BreadcrumbList` |
| Help | `BreadcrumbList` and `FAQPage` |
| City index, guide index, not found | none |

The breadcrumb names are the header links and the main heading. If a parent page
isn't in the manifest, it is left out. Every `<` in the JSON is escaped, so no text
can end the script.

## Checks

[`checkTree`](../../landing/site/check-tree.ts) reads the finished tree again
without the build's own results. A tree with a finding isn't published.

- It parses `sitemap.xml` and compares it with the manifest and the marketing list.
- It reads the header, the heading and the help text from the HTML and compares
  them with the JSON-LD. Any other script is refused.
- It refuses a file that belongs to no page.

`npm run test:site` runs it on the source build, and the unit tests run it on a
synthetic site with all 62 cities. The [landing workflow](../../.github/workflows/landing.yml)
starts when a file read by these tests changes.

## Public routes

[`route-request.js`](../../infra/landing/route-request.js) runs in CloudFront for each
viewer request, before the cache:

| Request | Result |
| --- | --- |
| Not `GET` or `HEAD` | `405` |
| Undecodable path, `..`, a backslash or a null character | `400` |
| `/ko/compare/`, `/ko/widget/`, `/{lang}/{section}/` with an optional name | Rewritten to the `index.html` object |
| The same without the trailing slash | `301` to the address with the slash, query preserved |
| Everything else, such as `/`, `/app-ads.txt`, `/mobile/*` | Unchanged |

The path is decoded once before it is matched. The function doesn't know which
pages exist. `/en/weather/no-such-city/` is rewritten, S3 has no such object, and
the visitor gets an error.

That error is `403` until the operator adds the custom error responses of the
[runbook](../operations/landing-deploy.md#62-error-responses-for-missing-pages).
Then it is `404` with the content of `/404.html`. That file itself is an ordinary
object: at its own address it answers `200`, with `noindex`.

## Who writes what

| Files | Writer |
| --- | --- |
| Marketing pages, `landing-assets/`, icons, `robots.txt` | Manual release |
| `sitemap.xml` | Manual release, from the checked-in file. The hourly job, once SC-4 hands it over |
| Generated pages, `404.html`, `site-assets/` | The hourly job (SC-4) only |
| `/app-ads.txt`, `/ads.txt`, `/mobile/*` | Their own procedures. Neither the build nor the function touches them |

The generated pages load no analytics and call no API. The consented GA4 header
policy stays with the marketing pages, including the shared `/ko/*` behavior.

## Not verified here

The repository tests run the function in Node.js, and the error responses exist
only as a local simulation. The deployed function, the cache policy, the header
policy of the six other language prefixes and the public error responses are read
in the owner operations OP-4 and OP-5 of the [plan](../../plans/issue-3452.md).
