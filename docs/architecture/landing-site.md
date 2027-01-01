# Landing site build and routing

How `https://todayweather.ai` gets its generated pages, its sitemap and its page
routes. The three Korean marketing pages (`/`, `/ko/compare/`, `/ko/widget/`) are
hand-written and released by hand. The city, guide, help, about and updates pages
in seven languages are built from source (#3452). The hand-written pages can be
released with or without links to them.

[Open the diagram](diagrams/landing-site.html) ([JSON source](diagrams/landing-site.json)).

**Status on 2027-01-01.** The build, the checks, the routing function, the hourly
publisher and its AWS template are in the repository. No generated page is public,
no stack exists, the schedule is off in the template, and the function version with
the new rule isn't deployed. The marketing pages haven't been released with the
[guarded commands](#marketing-release) yet. Statements below about AWS and the public edge describe
the [specification](../../specs/issue-3452.md) and the
[runbook](../operations/landing-deploy.md), not an observation.

## Build

[`buildSite`](../../landing/site/build.ts) turns its inputs into a tree of files in
memory. It opens no connection and reads no file, so the same inputs give the same
bytes. The callers read the files:

| Input | Source |
| --- | --- |
| City answers | Weather per city, from the publisher. `npm run build:site` has none, so it makes empty city indexes and no city page |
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
page. The build, the tree check and the [live check](#checks-of-the-operator) use it.
With 62 cities that is 156 addresses.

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
- It compares each city page's weather time with the manifest, its `data-request`
  with the city's request, and its declared air source with the content.
- It refuses a file that belongs to no page.
- It follows the links from the home page, with the marketing pages in their linked
  form. Every address of the sitemap has to be at most three links away.

`npm run test:site` runs it on the source build, and the unit tests run it on a
synthetic site with all 62 cities. The [landing workflow](../../.github/workflows/landing.yml)
starts when a file read by these tests changes.

## Hourly publication

[`publishSite`](../../landing/site/publish.ts) is one run. The clock, the two object
stores and the transport are passed in, so the tests run it without a network. The
command `npm run publish:site` passes the AWS CLI adapter of
[`stores.ts`](../../landing/site/stores.ts) and `fetch`. It has no option; its only
settings are the names of the two buckets.

1. Read the commit and the sources, and build the content pages.
2. Read the published city pages, the digests of the other published files, and the
   stored answers. An access error stops the run. It never counts as "missing".
3. Stop if a public page has air quality that the policy doesn't permit now.
4. Read the time of each published city page. If a page can't be verified, only its
   city fails, and that city isn't requested.
5. Request the answers and choose per city: the new answer, the stored one or none.
   A page never goes back in time while the city's request stays the same.
6. Build the whole site and run `checkTree`. A finding stops the run.
7. Repeat step 3, then upload what differs, in this order: stored answers,
   stylesheet, pages, indexes, `404.html`, `sitemap.xml`. A failed upload stops
   the rest, so the sitemap never lists a page that wasn't uploaded.
8. Fail if a city has no page of this run or its weather is over six hours old. The
   pages that were uploaded stay public.
9. Write the run summary to the private bucket, whatever happened.

A city page carries `data-request` on its `<main>`: the SHA-256 of what identifies the
request (coordinates, language, units, time zone, air source and policy version).
With it and the `content-sha256` of the object, a run knows whether the time of the
public page counts for the present request.

Equal bytes are never uploaded again, not even to repair a header. The run reports such
an object and the operator repairs it. A published stylesheet with other bytes stops the
run, because browsers keep its address for a year. The job deletes nothing and creates
no invalidation.

The present policy permits no air quality and no storage, so the private bucket gets run
summaries only. The run doesn't check the permission to publish weather. That is a
condition of the runbook before the first build.

### The job

[`stack.json`](../../infra/landing/site-publish/stack.json) describes the job. A schedule
at minute 17 of each hour, off by default, starts a CodeBuild project. The project has no
source connection and no GitHub credential. Its inline build specification clones the
public `master`, selects the commit and then runs the commands of the checkout.

| Mode | Commit |
| --- | --- |
| `activation` (default) | The approved full SHA. It must be on the first-parent history of `origin/master` |
| `rolling` | The current `master`. Set only after an accepted activation record |

A missing or wrong commit ends the build before it runs any code of the repository. One
build runs at a time. The role may read and write the job's keys of the landing bucket
and its private bucket, and may delete nothing. Two alarms go to the owner by e-mail: a
failed build, and three hours without a successful one.

The private bucket keeps run summaries for 35 days. No rule expires stored answers there:
their limit depends on a permission, and the operator proves it (runbook, 10.8).

### Checks of the operator

No workflow runs these. Neither writes anything.

| Command | What it does |
| --- | --- |
| `npm run check:site-live` | Requests the 156 expected addresses, `/404.html` and every other address of the public sitemap, only on `https://todayweather.ai` and without following redirects. Fails for a missing or unexpected address, a wrong answer, an ad script, air quality without permission, or weather over six hours old. Named exceptions give a trial, never a pass |
| `npm run check:site-copies` | Reads local files. Judges whether every private copy of an answer was gone by its deadline, and whether an earlier version of a page may be restored |

## Marketing release

[`landing-release.mjs`](../../scripts/landing-release.mjs) releases the three marketing
pages. An operator starts it; no workflow does. The checked-in HTML has no link to a
generated page. [`landing-links.mjs`](../../scripts/landing-links.mjs) adds the three
menu links and the home page's `Organization` and `WebSite` data for the *linked*
form. The tree check of the hourly job uses the same function, so the job checks the
links that a release would publish.

| Command | Reads | Writes |
| --- | --- | --- |
| `preview`, `plan` | Files on disk only | A local folder / nothing. Never permits an upload |
| `package` | Public `master`, and the target pages if linked | A private package with a receipt |
| `upload` | The same, and the bucket | A private backup and log, then the bucket |
| `restore` | `master`, an approved receipt and snapshot, the bucket, and the target pages if linked | The same as `upload` |
| `verify` | The public pages and, if linked, their targets | Nothing |

- **Both forms of a commit share their assets**, including one font, under
  `/landing-assets/<commit>/`. Only the three HTML files differ.
- **The bytes come from `master`.** The commit has to be on its first-parent line. The
  package is built again from the archive of that commit and compared.
- **The receipt lists every file with its hash.** The approver keeps the digest of the
  receipt in the private release log. The upload and the restore need that digest from
  the operator's environment; the package can't approve itself.
- **A linked form needs the activation record and working targets.** The targets are
  requested when the package is made and again right before the first write. A form
  without links needs neither, so it can be restored while a target is down.
- **Each write is conditional** on the object that was checked, and `index.html` is the
  last one. A failure after the first write leaves an execution log with status
  `incomplete` and the written versions.
- The tool never writes a sitemap or a generated page and never deletes.

The [runbook](../operations/landing-deploy.md#4-build-and-package-bundle) has the
steps, and what the operator has to decide.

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
| Marketing pages, `landing-assets/`, icons, `robots.txt` | [Manual release](#marketing-release) with an approved receipt |
| Generated pages, `404.html`, `site-assets/`, `sitemap.xml` | The hourly job only. Until its first build, the public sitemap stays the one of the last manual release |
| An earlier version of a generated page | The operator, with the schedule off and after `check:site-copies restore` |
| `/app-ads.txt`, `/ads.txt`, `/mobile/*` | Their own procedures. Neither the build nor the function touches them |

The generated pages load no analytics and call no API. The consented GA4 header
policy stays with the marketing pages, including the shared `/ko/*` behavior.

## Not verified here

The repository tests run the function in Node.js, and the error responses exist
only as a local simulation. The deployed function, the cache policy, the header
policy of the six other language prefixes and the public error responses are read
in the owner operations OP-4 and OP-5 of the [plan](../../plans/issue-3452.md).

The marketing release ran only with a local Git origin, a bucket in memory and
synthetic target pages. The first real package, upload and restore are owner operations.

The publisher ran only with stores and answers made by the tests, and the AWS CLI
adapter only with a fake runner. The inline build specification ran in local shells
against a local repository. The template was never deployed. Its image, roles, schedule
and alarms are checked in OP-5.
