# QR Redirector

A personal QR code redirector, live at `q.dekshanaghy.com`. Every code points
at a short slug on that one hostname; the slug redirects to a destination that
can be changed after the code is printed, and each scan is counted. An admin UI
creates links, styles their codes and shows the scan statistics.

The codes are mostly disposable: menus, signs, one-off prints. That shapes the
whole design. Losing the data would be an annoyance rather than a disaster, so
the system is as small as it can be while still letting a printed code be
re-pointed and measured.

## What it does

| Area | Behaviour |
|---|---|
| Links | Create, change the destination, delete. A new link gets a random five-character slug drawn from an alphabet without look-alike characters, or a custom slug. |
| Slugs | Unique, lower-case, and fixed once created, because the slug is what gets printed. Paths the Worker, Cloudflare or browsers own (`admin`, `api`, `favicon.ico` and the like) are reserved. |
| Destinations | Only absolute `http` and `https` URLs are accepted, so a code can never lead to a `javascript:` or `data:` URL. |
| Designer | Dot and corner patterns, foreground and background colours, a gradient foreground, a centre logo, a frame with a caption, and SVG and PNG export. |
| Statistics | For one link or for all of them together: scans in a chosen window, all-time scans, last scan, a per-day timeline, and breakdowns by country, device type, operating system and referrer. Across all links there is also the busiest day, the daily average and the most scanned links. |
| Admin | One page that never reloads. The link list sits above the statistics, selecting a link narrows the statistics to it, and links are created and edited in a side panel. |

Pausing or expiring links, tags, a fallback for unknown slugs, saved style
presets and non-link codes (WiFi, vCard) are deliberately left out.

![The admin with no link selected: the link list above headline numbers, a bar chart of scans per day and the most scanned links](docs/screenshots/link-list.png)

*The admin as it opens. With no link selected the statistics cover every link.
Scan counts leave out crawlers and link-preview fetchers.*

![The admin with one link selected: its row is highlighted and the statistics below are that link's own](docs/screenshots/stats.png)

*Selecting a link in the list shows that link's statistics, here over the last
30 days.*

![The side panel: link, pattern, colour, logo and frame settings beside a live preview of the framed code](docs/screenshots/designer.png)

*The side panel on an existing link. A new link uses the same form, with a
choice between a random and a custom slug where the fixed slug is shown here.
Saving closes the panel and selects the link. The screenshots show demo data on
a local instance.*

## Why it is built this way

- **One Cloudflare Worker does everything.** Redirects, the JSON API and the
  admin UI's static files are one deployment, so there is no server to run and
  nothing to keep in sync.
- **D1 is the only store.** Links, one saved design per link (logo included)
  and one row per scan live in a single database. Because the codes are
  disposable, there is no backup machinery beyond what D1 provides.
- **Redirects are never cached.** A slug answers with a `302` marked
  `no-store`, so a destination edit takes effect on the next scan and every
  scan reaches the Worker to be counted.
- **Counting a scan can neither slow nor break a redirect.** The scan row is
  written after the response has been sent, and a failed write is logged and
  dropped.
- **No IP addresses are stored.** A scan records time, country, device type,
  operating system and referrer host, plus a flag for crawlers and link-preview
  fetchers so the statistics can leave them out.
- **The admin is protected twice.** Cloudflare Access gates the admin and API
  paths at the edge, and the Worker verifies the Access token itself, so a
  mistake in the Access configuration does not expose the admin.
- **QR codes are rendered in the browser.** The Worker never draws a code; the
  designer bundles the QR library and exports SVG and PNG client-side, which
  keeps the Worker well inside its CPU budget.
- **The hostname is permanent.** It is encoded in every printed code, so the
  short-link host is a constant in the UI rather than a setting. Changing it
  would orphan every code already in the world.

```mermaid
flowchart LR
  phone[Phone scanning a code]
  owner[Owner's browser]
  dest[Destination URL]
  repo[GitHub repository]

  subgraph cf[Cloudflare: q.dekshanaghy.com]
    bypass[Access: public bypass]
    access[Access: owner sign-in]
    subgraph worker[Worker]
      router[Router]
      redirect[Redirect and scan logging]
      auth[Access token check]
      api[Links, designs and stats API]
      assets[Admin UI static files]
    end
    d1[(D1: links, designs, scans)]
  end

  phone -->|GET /slug| bypass --> router
  router --> redirect
  redirect -->|look up slug, log scan| d1
  redirect -->|302| phone
  phone --> dest
  owner -->|/admin and /api| access --> router
  router --> auth
  auth --> api
  auth --> assets
  api <--> d1
  repo -->|push to main: checks, migrations, deploy| worker
```

## How the pieces fit

The Worker's entry point is only a router: it decides whether a request is a
public path, an API call or an admin page, and hands it to the module that owns
that concern. Redirects, the API and the Access check are separate modules so
they can change independently.

The Worker and the UI share one contract module. It defines every API route
with its request and response types, the error envelope, the slug alphabet and
reserved-slug list, the design options, and limits such as the logo size cap.
Both sides import it, so a change to the API is a type error wherever it is not
followed through. The contract is the place to look for the API reference.

The admin UI is plain TypeScript built by Vite as a single page. Its URL is its
state: the selected link, the statistics window and the open side panel are all
read from and written to the address, so navigating never loads a page and any
view can be bookmarked. It talks to the API through one typed client built on
the contract.

The database schema lives in SQL migrations, applied by Wrangler. Deleting a
link removes its design and scans through foreign-key cascades. Timestamps are
Unix epoch milliseconds everywhere.

### A scan

```mermaid
sequenceDiagram
  participant P as Phone
  participant W as Worker
  participant D as D1
  P->>W: GET /slug
  W->>D: look up slug
  D-->>W: link id and destination
  W-->>P: 302 to destination, no-store
  Note over W,D: after the response is sent
  W-)D: insert scan row
```

Public paths are everything outside the admin and API paths, and they answer
`GET` and `HEAD` only.

| Request | Response |
|---|---|
| A known slug | `302` to the destination. A `GET` is logged as a scan; a `HEAD` is a probe and is not. |
| An unknown, malformed or reserved slug, or a path with more than one segment | A plain `404` page. Paths that cannot be slugs never reach the database. |
| `/` | Redirect to the admin. |
| The slug lookup itself fails | A `503` page asking the visitor to scan again, marked `no-store` so the outage cannot stick in a cache. |

What a scan row holds, and where each value comes from:

| Field | Source |
|---|---|
| Country | Cloudflare's country for the request. Unknown and Tor are stored as no country. |
| Device type and operating system | A handful of pattern tests on the User-Agent rather than a parsing library: the statistics only need coarse buckets, and the redirect path has to stay cheap. |
| Referrer | The host of the `Referer` header only, never the full URL. |
| Bot flag | Crawlers, link-preview fetchers, monitors and HTTP libraries by User-Agent, a missing User-Agent, and browser prefetch or prerender requests. |

Flagged scans are stored rather than discarded, so the statistics can
include them on request.

### The admin and its two locks

```mermaid
sequenceDiagram
  participant B as Owner's browser
  participant A as Cloudflare Access
  participant W as Worker
  participant S as Static assets
  B->>A: GET /admin/...
  A-->>B: sign-in, unless a session exists
  A->>W: request with Access token header
  W->>W: verify signature, issuer, audience, expiry
  alt token accepted
    W->>S: fetch the page or bundle
    S-->>W: admin UI file
    W-->>B: admin UI file
  else no token, bad token or keys unavailable
    W-->>B: 401 or 403
  end
```

Access is the lock people see: it asks for the owner's sign-in before any admin
or API request reaches the Worker. The Worker's own check is the lock that
still holds if Access is ever misconfigured:

- It verifies the token's signature against the team's published keys, and its
  issuer, audience and expiry. The audience is the AUD tag of the admin Access
  application, so a token issued for another application on the same team is
  refused.
- It fails closed. A Worker without its Access settings, or one that cannot
  fetch the keys, refuses the admin and API paths rather than serving them.
- It covers the UI's files as well as the API. The Worker is configured to run
  before static-asset matching on those paths, and the UI build puts every
  file under the admin path, so no asset is served unchecked and none can
  shadow a slug.

### The designer

The designer edits the contract's design options directly and redraws the
preview on every change. The QR library draws only the code; the tile behind
it and, when the frame is on, the frame, the caption and the short link printed
underneath are composed around it as one SVG; with the frame off the image is
the code alone. The preview shows that SVG and both exports are made from
it, so what is exported is what was previewed. The fonts are embedded in the
SVG so the text survives being opened elsewhere or rasterised, and the PNG is
sized for print. Each row of the link list has a Download action that runs the
same PNG export on the link's saved design, so a code can be fetched again
without opening the designer and is the file the designer would export.

A new link's random slug is generated in the browser so the preview already
shows the real code; the API's unique constraint is what settles a collision.
Saving creates or updates the link first and then stores the whole design, logo
included, as one row.

Styling trades against scannability, so the designer guards the two cases it
can measure:

- **A logo hides modules.** While a design has a logo, error correction is
  raised to the highest level, in the preview and in what is saved.
- **Low contrast defeats scanners.** The weakest contrast between anything
  drawn in the code and the background is shown beside the preview, with a
  warning below 4:1. A gradient counts as its faintest stop.

Neither guard replaces scanning a printed export with a real phone before it
goes on a wall: rounded dots, gradients and logos all reduce the margin a
camera has to work with.

### Statistics

All aggregation happens in SQL, in one batched round trip. One link's numbers
are served by an index on link and scan time, the numbers for all links by an
index on scan time alone. The window is whole UTC calendar days ending
today, so the timeline's bars and the headline numbers always agree, and days
without scans appear as zeros rather than gaps. The window length and the bot
filter live in the page's URL, so a view can be bookmarked. Long windows are
drawn as weekly bars, and the chart's numbers are also available as a table.

### Limits that shaped the design

D1 stores at most 2 MB per row and accepts SQL statements of at most 100 KB
with at most 100 bound parameters. A logo is therefore capped at 200 KB, in the
contract and again as a constraint in the schema, and is always written as a
bound parameter, never inlined into SQL text.

The free tiers (100,000 Worker requests and 100,000 D1 row writes per day,
500 MB per database) are far above what a personal redirector uses at one row
per scan, and scans are never pruned. A code that went viral is the case that
would change this: on the free plan, redirects stop answering once the daily
request limit is spent and resume when it resets.

## Working on it

Node and npm are the only prerequisites; Wrangler is a project dependency and
is always run through npm scripts or `npx`.

```sh
npm ci
npm run check
```

`npm run check` runs the same three checks as CI, and each has its own script:

| Check | What it covers |
|---|---|
| `npm run typecheck` | Regenerates the Worker's binding types from the Wrangler config, then type-checks the Worker and the UI as separate projects, because one targets the Workers runtime and the other the DOM. |
| `npm run lint` | Biome lint and formatting. `npm run format` applies the fixes. |
| `npm test` | Builds the UI, then runs Vitest inside the Workers runtime against a local D1 with the real migrations applied. Each test file gets its own empty database. |

`npm run dev` builds the UI and serves the whole Worker locally with a local
D1. Apply the schema to it once with
`npx wrangler d1 migrations apply qr-redirector --local`. Run `npm run dev:ui`
alongside it to rebuild the UI on change.

The Worker rejects every admin and API request it cannot verify, so local
development needs an explicit opt-out: a gitignored `.dev.vars` file holding
`ACCESS_DEV_BYPASS="insecure-local-dev"` together with empty
`ACCESS_TEAM_DOMAIN=""` and `ACCESS_AUD=""`. The bypass is honoured only while
both Access settings are empty and the variable is never part of the Wrangler
config, so a deployed Worker configured for Access cannot be opened by it. The
tests set the same three values in the Vitest config.

Codes designed locally still encode the production hostname, because that is
the only address a printed code may carry.

## Deploying

Continuous integration runs the checks on every push and pull request. A push
to `main` is the release: once the checks pass, the same workflow builds the
UI, applies any new D1 migrations and then deploys the Worker with Wrangler, so
nothing is deployed from a laptop. Migrations go first so the new code never
runs against a schema it does not know. The Worker already in production keeps
serving until the deploy step finishes, so a migration must not break the
version it briefly overlaps. Releases run one at a time and a release in
progress is never cancelled by a newer push.

The deploy job authenticates with a Cloudflare API token held in the
repository's secrets; that token is limited to Workers scripts, D1 and Workers
routes on the zone, so a leak cannot reach DNS or Access.

The Worker is served only at `q.dekshanaghy.com`, attached as a custom domain;
the `workers.dev` address and preview URLs are switched off because Access does
not cover them. The Access team domain and the admin application's AUD tag are
plain variables in the Wrangler config: they identify what to verify against
and are not secrets.

Two Access applications sit in front of the hostname:

| Application | Paths | Effect |
|---|---|---|
| QR Redirector admin | `/admin` and `/api` | Requires the owner's sign-in, a one-time PIN sent to the single allowed email address. Its AUD tag is what the Worker checks. |
| QR Redirector public redirects | Every other path | Bypasses Access. A wildcard Access application covers the rest of the zone, so without this bypass every scan would land on a login page. |

After any change to Access or to the Worker's routes, check both sides of that
split from a browser with no session: an unknown slug must answer `404`
without a login, and `/admin` and `/api` must redirect to the Access sign-in.
