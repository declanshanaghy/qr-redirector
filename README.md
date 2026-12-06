# QR Redirector

A personal QR code redirector. Every code points at a short slug on one
hostname; the slug redirects to a destination that can be changed after the
code is printed, and each scan is counted. An admin UI creates links, styles
their codes and shows the scan statistics.

## Why it is built this way

- **One Cloudflare Worker does everything.** Redirects, the JSON API and the
  admin UI's static files are one deployment, so there is no server to run and
  nothing to keep in sync.
- **D1 is the only store.** Links, one saved design per link (logo included)
  and one row per scan live in a single database. The codes are mostly
  disposable, so there is no backup machinery beyond what D1 provides.
- **Redirects are never cached.** A destination edit takes effect on the next
  scan and every scan reaches the Worker to be counted. The scan is written
  after the response is sent, so logging can neither slow nor break a redirect.
- **No IP addresses are stored.** A scan records time, country, device type,
  operating system and referrer host, plus a flag for crawlers and link-preview
  fetchers so the statistics can leave them out.
- **The admin is protected twice.** Cloudflare Access gates the admin and API
  paths at the edge, and the Worker verifies the Access token itself: its
  signature against the team's published keys, its audience and its expiry.
  The check fails closed, so a Worker without its Access settings, or one that
  cannot fetch the keys, refuses those paths rather than serving them. To make
  that second check cover the UI's files too, the Worker is configured to run
  before static-asset matching on those paths, and the UI build puts every
  file under the admin path.
- **QR codes are rendered in the browser.** The Worker never draws a code; the
  designer bundles the QR library and exports SVG and PNG client-side, which
  keeps the Worker well inside its CPU budget.

```mermaid
flowchart LR
  phone[Phone scanning a code]
  owner[Owner's browser]
  dest[Destination URL]

  subgraph cf[Cloudflare]
    access[Access: owner only]
    subgraph worker[Worker]
      router[Router]
      redirect[Redirect and scan logging]
      auth[Access token check]
      api[Links, designs and stats API]
      assets[Admin UI static files]
    end
    d1[(D1: links, designs, scans)]
  end

  phone -->|GET /slug| router
  router --> redirect
  redirect -->|look up slug, log scan| d1
  redirect -->|302| phone
  phone --> dest
  owner --> access --> router
  router --> auth
  auth --> api
  auth --> assets
  api <--> d1
```

## How the pieces fit

The Worker's entry point is only a router: it decides whether a request is a
public path, an API call or an admin page, and hands it to the module that owns
that concern. Redirects, the API and the Access check are separate modules so
they can change independently.

The Worker and the UI share one contract module. It defines every API route
with its request and response types, the error envelope, the slug alphabet and
reserved-slug list, and limits such as the logo size cap. Both sides import it,
so a change to the API is a type error wherever it is not followed through.
The contract is the place to look for the API reference.

The admin UI is plain TypeScript built by Vite as separate pages, one for the
link list and designer and one for statistics, each with its own entry point.
The pages talk to the API through one typed client built on the contract.

The database schema lives in SQL migrations, applied by Wrangler. Deleting a
link removes its design and scans through foreign-key cascades. Timestamps are
Unix epoch milliseconds everywhere.

### Limits that shaped the design

D1 stores at most 2 MB per row and accepts SQL statements of at most 100 KB
with at most 100 bound parameters. A logo is therefore capped at 200 KB and is
always written as a bound parameter, never inlined into SQL text. The free
tiers (100,000 Worker requests and 100,000 D1 row writes per day, 500 MB per
database) are far above what a personal redirector uses at one row per scan.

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
`npx wrangler d1 migrations apply DB --local`. Run `npm run dev:ui` alongside
it to rebuild the UI on change.

The Worker rejects every admin and API request it cannot verify, so local
development needs an explicit opt-out: a gitignored `.dev.vars` file holding
`ACCESS_DEV_BYPASS="insecure-local-dev"` together with empty
`ACCESS_TEAM_DOMAIN=""` and `ACCESS_AUD=""`. The bypass is honoured only while
both Access settings are empty and the variable is never part of the Wrangler
config, so a deployed Worker configured for Access cannot be opened by it. The
tests set the same three values in the Vitest config.

## Deploying

Continuous integration runs the checks on every push and pull request. A push
to `main` is the release: once the checks pass, the same workflow applies any
new D1 migrations and deploys the Worker with Wrangler, so nothing is deployed
from a laptop. The deploy job authenticates with a Cloudflare API token held in
the repository's secrets; that token is limited to Workers scripts, D1 and
Workers routes on the zone, so a leak cannot reach DNS or Access.

The Worker is served only at `q.dekshanaghy.com`, attached as a custom domain;
the `workers.dev` address is switched off because Access does not cover it.
Two Access applications sit in front of the hostname. One requires the owner's
sign-in on `/admin` and `/api`, and its AUD tag is what the Worker checks. The
other bypasses Access for every other path, which keeps redirects public even
though a wildcard Access application covers the rest of the zone.
