# 0016. GitHub Actions deploys main, after the tests, and waits until it is live

- Status: Accepted
- Decided: 2026-11-28 · Recorded: 2026-11-28

## Context
Northflank built and deployed each push to `main` itself, through its GitHub App. On 28 November
a push never started a build: GitHub had the commit and CI ran, Northflank could read it, its
settings were right, and nothing anywhere said a deploy was missing. The teacher was still on the
old version hours later, and the developer only found out when a feature they'd shipped wasn't
there. Neither GitHub nor Northflank shows a GitHub App's deliveries to the people using it, so
there was nothing to check. Northflank also built every push whether the tests passed or not.

## Decision
- The `deploy` job in `.github/workflows/ci.yml` runs after the backend and frontend jobs pass,
  only for `main` (a push, or "Run workflow" by hand to redeploy). It runs
  `.github/scripts/deploy-northflank.sh`, which uses Northflank's API to build exactly the pushed
  commit and then waits until it is live. Northflank's own automatic build on push is turned
  **off** once this has deployed once (README, « Deploying »); its automatic deploy of a finished
  build stays on.
- **"Live" means**: the build of that commit succeeded, the active deployment is that commit
  with its rollout `COMPLETED`, dated after that deployment was created (a `COMPLETED` left from
  the previous rollout says nothing), and `/health` then answers `ok`. Northflank's readiness
  probe on `/health` holds traffic on the old container until the new one answers, so the
  rollout status is what says the new version is serving. `/health` alone would answer for the
  old one.
- The job runs in the `production` environment, so each deploy shows on the repo's Deployments
  page and on its commit, green or red. Its secrets (`NORTHFLANK_API_TOKEN`, `APP_URL`) belong to
  that environment, which only `main` may deploy to. The token's API role has only
  *Project > Services > General > Read* and *Update*, so the service's secrets are never in what
  it reads back.
- **The repository is public, so its Actions logs are too.** The script prints only fields it
  picks out (build id, status, short commit, Northflank's error message), never a whole answer,
  the app's address, build logs or container logs (those can hold students' data). A failure
  names the `northflank` CLI command that shows the rest.
- One deploy at a time (`concurrency: production`), and a running one is never cancelled: the
  service rolls out its newest build, so overlapping runs could leave an older commit live. A
  waiting run is replaced by a newer one, which holds its commit.
- **Only the tip of `main` deploys.** « Re-run » reuses its run's commit, so re-running an old
  failed deploy would put older code live: the job fails instead, saying where `main` is. To
  redeploy, « Run workflow » on `main`.

## Rejected
- **Keeping Northflank's build on push**: it is what failed without a trace, and it deploys a
  commit whose tests fail.
- **Leaving it on as well**: every push would build twice, and a failing commit would still
  go out through Northflank's side.
- **The `/health` check alone**: during a rollout, or when a new container crashes on start
  (a failed migration), the old one keeps answering, so it would report success.
- **A version endpoint (`/health` naming its commit)**: it would prove the version from
  outside, but it is a backend and image change for what the rollout status already shows.
  Revisit if a deploy ever goes green while the old version still serves.
- **Printing build or container logs into the job**: they'd be readable by anyone.

## Consequences
- A deploy that didn't happen, failed to build, never went live or isn't healthy turns the commit
  red, with the reason in the job. Northflank is only needed for the logs behind it.
- Deploys now depend on GitHub Actions and a Northflank token. An expired or revoked token fails
  at once with a message saying so. A change in Northflank's API fails at the first missing
  field rather than waiting out a timeout.
- A commit that fails its tests is never deployed. An urgent fix still goes through CI (about 2
  minutes); the Northflank CLI can still build by hand in an emergency.
- Only `main` deploys. Previews of pull requests are not set up.
- Two pushes in quick succession: the first one's deploy fails (« main is now at … »), and the
  second deploys both.
- Not yet confirmed when this was written: that Northflank still deploys a build started
  through the API once its build on push is off. If it doesn't, the first deploy after the
  switch fails with « isn't live », and the setting to check is the service's automatic deploy.
