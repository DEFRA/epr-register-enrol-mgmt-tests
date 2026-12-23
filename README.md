epr-register-enrol-mgmt-tests

The template to create a service that runs WDIO tests against an environment.

- [Local](#local)
  - [Requirements](#requirements)
    - [Node.js](#nodejs)
  - [Setup](#setup)
  - [Running local tests](#running-local-tests)
  - [Debugging local tests](#debugging-local-tests)
- [Production](#production)
  - [Debugging tests](#debugging-tests)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Local Development

### Requirements

#### Node.js

Please install [Node.js](http://nodejs.org/) `>= v20` and [npm](https://nodejs.org/) `>= v9`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
nvm use
```

### Setup

Install application dependencies:

```bash
npm install
```

### Git hooks

A `pre-commit` hook runs a security audit, format checks and linting before
allowing a commit. Enable it once per clone:

```bash
npm run setup:husky
```

Bypass in an emergency with `git commit --no-verify`.

### Unit tests

The helpers that build the wdio run (`test/support/*.test.js`) have unit
tests on Node's own test runner; the PR check runs them:

```bash
npm run test:unit
```

### Running local tests

Start application you are testing on the url specified in `baseUrl` [wdio.local.conf.js](wdio.local.conf.js)

```bash
npm run test:local
```

### Debugging local tests

```bash
npm run test:local:debug
```

## Production

### Running the tests

Tests are run from the CDP-Portal under the Test Suites section. Before any changes can be run, a new docker image must be built, this will happen automatically when a pull request is merged into the `main` branch.
You can check the progress of the build under the actions section of this repository. Builds typically take around 1-2 minutes.

The results of the test run are made available in the portal.

### How the specs log in

Almost every spec logs in through management-fe's built-in **Stub Login**
page (`/auth/regulator/login`, `test/page-objects/login.page.js`): the
"Log in" button for a caseworker (optionally with a nation role) or "Sign in
as support user". That page is enabled (`AUTH_STUB_ENABLED=true`) locally, in
the compose/GitHub runs and on CDP test and perf-test, so those specs run the
same everywhere. Nation personas exist only on the built-in stub, so specs
that need them stay on it.

On CDP **test** and **perf-test** the Stub Login page also shows "Sign in with
Entra ID", which goes to the **Entra ID stub**
([epr-register-enrol-entra-stub](https://github.com/DEFRA/epr-register-enrol-entra-stub))
instead of real Entra ID. `test/specs/ra-537-entra-stub-login.e2e.js` logs in
that way, as the stub's personas (listed in
`test/page-objects/entra-stub-login.page.js`, password `pass`). It runs only
when `ENTRA_STUB_LOGIN=true`: cdp-app-config sets it for this suite on test and
perf-test, and `wdio.github.conf.js` sets it for the compose stack, which runs
the same stub. On a local stack with no Entra ID configured the button isn't
rendered, and on dev it goes to real Entra ID, so the spec is skipped there.

### Test data: every spec creates its own work items

CDP test's Mongo is never reset, so no spec relies on data it did not create,
on list positions, or on fixed organisation names. Each spec creates uniquely
named items in one of four ways (the seeded fixtures below aside). The one
exceptions are Path B for add-ORS, for ORS updates and for tonnage band
upgrades, which need the monorepo root stack's seeded orgs 50019, 50025 and
50020, reset them themselves and skip everywhere else:

- **The "Create work item" form** (`WorkItemsPage.createWorkItem`), for specs
  that need only the fields the form captures.
- **Path A: case-management-only items** (`test/support/work-item-api.js`).
  A signed `POST /work-items` to management-be with a rich payload, for
  display, list, assignment, SLA, query and Notify specs. The rich fixtures
  live in `test/support/*-fixture.js`, except add-ORS in-year change
  submissions (RA-739), which `test/support/in-year-change-api.js` builds and
  submits, one work item per site, and ORS update submissions (RA-782),
  which `test/support/update-overseas-site-api.js` submits as one POST per
  operator request, updates and any add together under one SUB reference
  (RA-767). An ORS update's push at confirm applicant contact fails as an
  add-ORS one does (below), so ra-782-update-ors-review stops there. ORS
  withdrawal submissions (RA-813), which `test/support/withdraw-overseas-site-api.js`
  submits as one POST per operator request with a withdrawal per site, are
  the same: ra-813-withdraw-ors-review stops at confirm applicant contact.
  Each item's `operatorOrganisationId`
  starts `e2e-`, which marks it as a test organisation whose ReEx lookups
  management-be answers from its own test data. The operator's side of a
  query or withdrawal is played by `query-resubmission.js` and
  `operator-withdrawal.js`, calling management-be as the operator's service.
- **Path B: operator-journey-backed items**
  (`test/support/operator-backend-api.js`). The application is built and
  submitted through the Registration & Accreditation service backend, which
  creates the case-management item itself. Every spec that approves or
  refuses, or checks a status that backend applied, uses this path, because
  the backend only accepts a decision for an application it owns. The one
  exception is a spec that relies on that refusal: add-ORS (RA-495) items
  are pushed to that backend's change-request status route, which answers
  404 for an item it does not hold, so a Path A add-ORS item can take a
  determination but never complete confirm applicant contact. A queried one
  takes the determination too (RA-884): management-be closes the query in the
  same write, then pushes the close to that backend, which refuses it, so
  confirm applicant contact fails on the undelivered close before the outcome
  is pushed; ra-884-determination-with-open-query relies on that.
  ra-495-add-ors-status-push.e2e.js uses that to cover the failed push and
  the retry. Its check that an unsigned push gets a 401 is skipped (the run
  log says so) where the run plays management-be unsigned
  (`CASE_MANAGEMENT_PUSH_ENABLED` without `CASE_MANAGEMENT_PUSH_SECRET`, as
  `wdio.local.conf.js` sets for the monorepo root's stack): that backend
  runs as Development and trusts the case-management headers, so it answers 404.
- **Path B for add-ORS** (`test/support/operator-change-requests.js`). An
  in-year change request submitted through that backend, which raises the
  add-ORS work item itself. It needs an accreditation with a registered
  overseas site not yet on it, which no API creates, so it uses org 50019,
  which only the DEFRA/epr-register-enrol monorepo's root stack seeds.
  Granting a site is one-way, so the spec resets the org in the stack's
  MongoDB before and after: set `MONOREPO_MONGO_URL`
  (`wdio.local.conf.js` defaults it to `localhost:27017`; from the root
  stack's `mgmt-tests` container pass
  `-e MONOREPO_MONGO_URL=mongodb://mongodb:27017/?directConnection=true`).
  ra-495-add-ors-operator-journey.e2e.js,
  ra-769-accreditation-summary-journey.e2e.js,
  ra-770-related-requests-journey.e2e.js and the closing journey in
  ra-800-add-ors-change-valid-from.e2e.js (the rest of that spec uses Path A)
  skip without it, or on a stack with no such org. Every reset deletes all of
  the org's change requests and their add-ORS work items, including any you
  made by hand. RA-769's journey also grants and resets Delhi, and RA-770's
  submits Rotterdam and Delhi together and resets both. Don't run any of the
  four while the fe-tests @monorepo specs (including the fe-tests#200 specs,
  which also use Delhi) run: they share the org. The four clash with each
  other too: `wdio.conf.js` runs one spec at a time, so a single run is safe,
  but `test:github` runs several browser sessions at once (`E2E_SESSIONS`,
  see "Parallel sessions and spec groups"), and two of them against the
  root stack can reach org 50019 at once.
- **Path B for ORS updates** (`test/support/operator-ors-updates.js`,
  RA-782). A change to an accredited ORS's details submitted through that
  backend, which raises the ORS update work item; confirming applicant
  contact then grants it there (the ORS takes the new details) or refuses
  it. It needs an accreditation with accredited ORSs, which only the root
  stack's seeded org 50025 has. A grant changes the ORS for good, so
  ra-782-update-ors-operator-journey.e2e.js resets 50025 before and after:
  it deletes all of the org's change requests, including any made by hand
  on the stack, and their ORS work items and submissions, and puts ORSs 001
  and 002 back as the seed leaves them on the accreditation application.
  With dual-write on (as on the root stack), it also rolls the domain
  model's versions of those ORSs and of the Accreditation back to before the first
  grant, and says in the run log anything there it did not expect. It
  skips without `MONOREPO_MONGO_URL` or on a stack with no such org. The
  fe-tests @monorepo specs update-accredited-ors and review-ors-update use
  50025 too: don't run them at the same time. The RA-782 specs need the
  RA-782 service changes (management-be, management-fe and the operator
  journey backend): merge this repo's RA-782 PR after theirs, as CI's
  journey tests run the services' `:latest` images.
- **Path B for ORS withdrawals** (`test/support/operator-ors-withdrawals.js`,
  RA-676). The same route for withdrawing an accredited ORS, with its interim
  sites, from the accreditation: the helper builds and submits the withdrawal
  through the operator journey backend, and confirming applicant contact in
  ra-676-withdraw-ors-operator-journey.e2e.js grants it (the ORS leaves the
  accreditation from the effective date entered and stays Registered) or
  refuses it. It uses org 50025 and resets it as the RA-782 spec does, before
  and after: all of the org's change requests, work items and submissions are
  deleted, and the ORSs go back as the seed leaves them. Don't run it at the
  same time as the RA-782 spec or the fe-tests @monorepo specs on 50025. It
  needs the RA-676 changes in management-be, management-fe and the operator
  journey backend.
- **Path B for tonnage band upgrades**
  (`test/support/operator-tonnage-upgrades.js`, RA-497). A request to move
  an Approved accreditation to a higher tonnage band, made and submitted
  through that backend, which raises the `upgrade-tonnage-band` work item;
  confirming applicant contact then grants it there (the accreditation moves
  to the requested band) or refuses it. No API creates an Approved
  accreditation with a tonnage band, so it uses org 50020's Plastic exporter
  accreditation, which the dev seed puts on "Up to 500 tonnes".
  ra-499-838-tonnage-upgrade.e2e.js resets 50020 before and after: it deletes
  the org's tonnage band upgrade requests, including any made by hand on the
  stack, and their work items and submissions, puts the band back to the
  seeded "Up to 500 tonnes" and, with dual-write on, rolls the domain model
  Accreditation's band changes back, failing on anything there it did not
  expect. It skips without `MONOREPO_MONGO_URL` or on a stack with no such
  org. Don't run it while you test tonnage band upgrades by hand on 50020, or
  at the same time as the fe-tests @monorepo specs that use 50020's tonnage
  band.

Six cases, for five tickets, need a document no API can create:

- RA-342: a work item with legacy template-snapshot fields;
- RA-611: an item whose SLA clock started before 1 January;
- RA-691: an approved item whose accreditation number has already been
  corrected, with the `accreditation-number-corrected` history entry the
  (since removed) one-off migration wrote;
- RA-764: organisation 500069's two 2027 cases, one per registration
  (Northern Ireland `R26NR5000690003GR` and England `R26ER5002260055GR`),
  seeded under its old name "Encirc Ltd" with no history, for the one-off
  migration that renames them (see the compose-stack section below);
- RA-751: an archived `withdrawn` item (`00000751-…`) whose
  `payload.archivedAt` is three days before management-be last started, for
  the `archived=true` search filter.

management-be seeds all of them with fixed ids (`test/support/seeded-fixtures.js`)
when `TestOrganisations__Enabled=true`, and replaces them with the pristine
copy every time it starts. Specs open them by id, and leave them usable by the
next run, because between restarts they keep whatever the last run did.

Every operator email is GOV.UK Notify's simulated delivered address.

The test runner (a Node process, not the browser) reaches the backends
directly. `test/support/backend-api.js` holds every base URL and header:

| Variable                         | Meaning                                                                                                                                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MANAGEMENT_BE_URL`              | management-be base URL                                                                                                                                                                                                                            |
| `OPERATOR_BACKEND_URL`           | Registration & Accreditation service backend base URL                                                                                                                                                                                             |
| `MANAGEMENT_BE_SHARED_SECRET`    | signs management-be requests (v3 HMAC) as the `epr-register-enrol-mgmt-tests` caller, when set                                                                                                                                                    |
| `OPERATOR_BACKEND_SHARED_SECRET` | sent as `Authorization: Bearer` to the operator backend, when set                                                                                                                                                                                 |
| `ADMIN_UI_CALLER_ENABLED`        | "true" where the suite may play the Admin UI (`epr-register-enrol-admin`); unset on CDP. When unset, the RA-751 and RA-752 Admin UI blocks are skipped and the run log says so                                                                    |
| `ADMIN_UI_SHARED_SECRET`         | signs management-be requests as the Admin UI: management-be's `AUTH_SHARED_SECRET__ADMIN_UI`, when set                                                                                                                                            |
| `REEX_COMPOSE_STUB_ENABLED`      | "true" where management-be reaches ReEx through `docker/stubs/external-services-stub.mjs` (set only by `wdio.github.conf.js`). When unset, the RA-752 cases that need a ReEx "no record" 404 or a ReEx outage are skipped and the run log says so |
| `MONOREPO_MONGO_URL`             | the monorepo root stack's MongoDB, for Path B for add-ORS (`operator-change-requests.js`), ORS updates (`operator-ors-updates.js`) and tonnage band upgrades (`operator-tonnage-upgrades.js`)                                                     |

`wdio.conf.js` derives the three URLs from `ENVIRONMENT` unless they are set, and
reads the secrets from the environment. `wdio.github.conf.js` points at the
compose stack's published ports and secrets.

## Requirements of CDP Environment Tests

1. Your service builds as a docker container using the `.github/workflows/publish.yml`
   The workflow tags the docker images allowing the CDP Portal to identify how the container should be run on the platform.
   It also ensures its published to the correct docker repository.

2. The Dockerfile's entrypoint script should return exit code of 0 if the test suite passes or 1/>0 if it fails

3. Test reports should be published to S3 using the script in `./bin/publish-tests.sh`

## Running on GitHub

Alternatively you can run the test suite as a GitHub workflow.
Test runs on GitHub are not able to connect to the CDP Test environments. Instead, they run the tests agains a version of the services running in docker.
A docker compose `compose.yml` is included as a starting point, which includes the databases (mongodb, redis) and infrastructure (localstack) pre-setup.

Steps:

1. Edit the compose.yml to include your services.
2. Modify the scripts in docker/scripts to pre-populate the database, if required and create any localstack resources.
3. Test the setup locally with `docker compose up` and `npm run test:github`
4. Set up the workflow trigger in `.github/workflows/journey-tests`.

By default, the provided workflow will run when triggered manually from GitHub or when triggered by another workflow.

If you want to use the repository exclusively for running docker composed based test suites consider displaying the publish.yml workflow.

### The compose stack mirrors CDP test

`compose.yml` runs management-be, management-fe and the Registration &
Accreditation service backend with their deployed settings rather than
Development ones: no demo seed data, a shared secret on every
service-to-service call, and ReEx and CDP's outbound proxy stood in for by
`docker/stubs/external-services-stub.mjs`, so the backends use their real HTTP
clients. The ReEx stand-in has no record of any organisation, answering as
ReEx does (404 "Organisation not found"), except that it answers 503 for an
organisation id starting `reex-unavailable-`, so a spec can make ReEx
unavailable for one item (RA-752). With no Notify API key, management-be uses its no-op GOV.UK Notify
client, which writes the same audit entries. It also runs cdp-uploader and the
Entra ID stub. With `TestOrganisations__Enabled=true`, management-be seeds the
fixtures no API can create (see "Test data" above; ids in
`test/support/seeded-fixtures.js`) and resets them at every start, exactly as
on CDP test.
MongoDB runs as a single-node replica set (`rs0`), as CDP's does, because
management-be writes in-year change submissions in multi-document transactions
(RA-739). Its healthcheck initiates the set on first start.

One deliberate difference from CDP test: `docker/config/management-be.env`
enables management-be's RA-764 one-off migration
(`Migrations__Ra764OrganisationNameCorrection__*`), which renames both RA-764
fixtures from "Encirc Ltd" to "VIDRALA UK & IRELAND LIMITED" after the fixture
reset on every start. CDP test never sets those keys, so there the fixtures
keep their old name, and `ra-764-organisation-renamed.e2e.js`, gated on
`RA764_ORGANISATION_NAME_MIGRATION_ENABLED` (set only by
`wdio.github.conf.js`), is skipped. The keys, the gate and the spec go when
the migration is removed.
Specs that follow a download link upload their own PDFs through cdp-uploader
(`test/support/cdp-uploader.js`, `CDP_UPLOADER_URL`, `FILE_UPLOAD_S3_BUCKET`)
on every run, so nothing is pre-loaded into S3. The settings the RA-000 cdp-app-config change touched
are switchable. The defaults are CDP test after that change; to reproduce CDP
test as it was before it:

```bash
docker compose --env-file docker/config/cdp-test-baseline.env up -d --wait
```

`compose.yml` defaults to `:latest` for every service image, which can lag
`main`; to run against a specific build, set `MANAGEMENT_BE` /
`MANAGEMENT_FE` / `OPERATOR_BE` to a tag you have built locally:

```bash
MANAGEMENT_BE=mytag MANAGEMENT_FE=mytag OPERATOR_BE=mytag docker compose up -d
```

### Parallel sessions and spec groups

`npm run test:github` runs `E2E_SESSIONS` browser sessions at once (default
4). That one setting is both wdio's `maxInstances` and selenium's
`SE_NODE_MAX_SESSIONS` in `compose.yml`, so set it for `docker compose up`
and the test run alike; `run-journey-tests` takes it as its `sessions`
input.

```bash
E2E_SESSIONS=6 docker compose up -d --wait
E2E_SESSIONS=6 npm run test:github
```

The spec files run in groups, each group in one worker and one browser
session, one file after another (`test/support/wdio-specs.js`), so a worker
and a session start once per group, not once per file. The groups are cut
from the files in name order and get smaller towards the end of the run;
nothing lists them by hand, so a new spec file joins a group by itself and
every file runs once. `--spec` still runs just the files you name.

Between two files of a group the browser is reset as a new worker would have
it (`test/support/fresh-browser.js`): cookies cleared on management-fe and
the Entra ID stub (so nobody is still signed in), the window back to its
starting size with no emulated viewport, and the cookie banner answer seeded
again. Module-level state in `test/support` and the page objects is shared
by the files of a group: keep it to what holds for the whole run, or reset it
there.

### Journey tests failing on specs you didn't write

**Merge `main` into every paired branch before investigating.**

PR CI tests the **merge commit** — your branch merged into `main` — so it runs
every spec on `main`, including ones added after you branched. But
`run-journey-tests` **branch-matches**: it looks for a branch of the same name
in `epr-register-enrol-management-fe`, `-management-be` and
`epr-register-enrol-backend` and, when one exists, builds those services from
_that branch_ rather than from `main`.

Those two facts pull in opposite directions. If a story merges to `main` after
your branch was cut, you get its **new specs** running against **partner code
that predates them**, and they fail. Nothing is broken; the branch is simply
behind.

The diagnostic tell:

> Failures cluster **entirely inside one spec file you have never touched**,
> whose story merged to `main` recently — and your own specs all pass.

A red run caused by your change looks different: it lands in the specs and page
objects your change actually touches.

Merging `main` into **this** repo is **not sufficient**, and that is the
non-obvious half. It brings the new specs in, but the partner _images_ still
have to carry the code those specs exercise. Every paired branch needs it:

```bash
# in each of mgmt-tests, management-fe, management-be and
# epr-register-enrol-backend, on the shared branch name:
git merge origin/main
```

Then re-trigger the run rather than pushing an empty commit — the action
re-resolves the partner branches with `git ls-remote` at run time, so a rerun
of the same commit picks up their new heads.

This is not a defect to be fixed. Testing the merge commit against
branch-matched images is what allows three repositories' pull requests to be
verified together at all; a long-lived branch going red when `main` moves is
that design working, and the remedy is a merge you would do before merging
anyway.

### Reproducing a CI failure locally: mind the network namespace

CI runs `wdio` **on the runner host** (`setup-node` → `npm ci` →
`npm run test:github`), with the stack in Docker. So a spec helper that fetches
a backend directly at `http://localhost:8085` or `:8080` works, because
`compose.yml` publishes those ports to the host. Only the _browser_ is in a container.

Run `wdio` **inside** a container joined to the compose network instead — a
reasonable thing to do when the host's Node version doesn't match `.nvmrc` —
and `localhost` becomes the container itself. Those helpers fail with
`TypeError: fetch failed` while the browser-driven assertions carry on working,
so most of the suite passes and one file collapses. Point them at the service
name:

```bash
-e MANAGEMENT_BE_URL=http://epr-register-enrol-management-be:8085
-e OPERATOR_BACKEND_URL=http://epr-register-enrol-backend:8080
```

The wider lesson is worth more than the fix:

> **A reproduction that fails differently from the thing you're reproducing is
> not a reproduction.**

This bit during RA-292. A local run of a CI failure died on
`TypeError: fetch failed`; CI had failed on assertions. Same file, same tests,
entirely different cause. Read as a successful reproduction it said "this story
is broken on `main`" — and would have sent someone hunting a regression in
merged code that was working perfectly. The mismatch in _failure shape_ was the
only thing distinguishing a real reproduction from an accident of local
plumbing.

So before drawing a conclusion from a local repro, check it fails **the same
way**: same error type, same assertion, same tests. If it doesn't, you are
debugging your own environment.

`epr-register-enrol-management-be`'s README has a companion entry,
**"Checks that don't check"**, cataloguing the same family from the other side —
checks that appear to exercise a path they never touch, each failing quietly and
in the direction the author was hoping for. This trap is that pattern seen from
the reproduction end, and it is listed there as one of the four instances.

## Writing specs: ask each question of the element that can answer it

A container's rendered text is the **union of its children's**. So a question
phrased _"does this line say X"_ can only be asked of the line. A container can
answer _"does this subtree contain X anywhere"_ — and nothing narrower.

Both failure directions turned up on one story (RA-292), which is why this is
written down rather than left to taste:

| Scoped to a container                                                                   | What happens                                                                                                                                                           |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Absence** — "the country is not on the site name line", asked of the whole site block | Fails **immediately**, because the block also contains the address, which contains the country. False by construction. Annoying, but self-announcing.                  |
| **Presence** — "this site is flagged new", asked of the whole site block                | **Passes for the wrong reason** and keeps passing. An interim site renders _inside_ its parent ORS block, so a new interim site makes its not-new parent look flagged. |

The second is the dangerous one. It goes green on day one and stays green, so
nothing ever prompts anyone to look; it was caught only by going looking for it.

The rule in practice, using this suite's page object:

```js
// WRONG — flaggedBlockNamed() returns the whole block
const block = await detail.flaggedBlockNamed('overseasSite', name)
expect(await block.getText()).not.toContain(country)

// RIGHT — read the specific line
const line = await detail.blockFieldText(
  'overseasSite',
  name,
  'overseas-site-name'
)
expect(line).not.toContain(country)
```

The same reasoning is why the `NEW: ` prefix helpers resolve a per-kind _line_
element (`overseas-site-name`, `interim-site-name`) rather than reading block
text, and why marker lookups use **exact** `data-testid` values — a suffix
selector such as `[data-testid$="new-tag"]` scoped to an ORS also matches its
nested interim site's marker.

## BrowserStack

Two wdio configuration files are provided to help run the tests using BrowserStack in both a GitHub workflow (`wdio.github.browserstack.conf.js`) and from the CDP Portal (`wdio.browserstack.conf.js`).
They can be run from npm using the `npm run test:browserstack` (for running via portal) and `npm run test:github:browserstack` (from GitHib runner).
See the CDP Documentation for more details.

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government licence v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
