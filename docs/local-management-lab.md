# Isolated localhost lab

Mission 002 uses a user-owned [Lima 2.3.0](https://github.com/lima-vm/lima/releases/tag/v2.3.0)
VM with Docker inside it. No Docker
Desktop, Homebrew install, privileged Mac helper, global Docker context, or
login-start service is required. The runtime archive is SHA256 checked.

From the repository root, with Node 22 and the locked npm dependencies installed:

```sh
node scripts/local-lab.mjs setup   # first time: runtime, VM, infrastructure, Prisma
node scripts/local-lab.mjs up      # infrastructure + web only
node scripts/local-lab.mjs status
node scripts/local-lab-smoke.mjs   # creates/reuses a disposable local test account
node scripts/local-lab.mjs down    # stops web, both containers, and this VM
```

Open <http://localhost:3101/register> to create your own local account.
The server binds only to `127.0.0.1:3101`.

`setup` and `up` leave existing lab users disarmed: kill switch on, workspace
mode paper, live disabled, and bots stopped. They refuse any lab containing
venue connections. New accounts start with the kill switch on when the lab
environment marker is present. No worker, scheduler, MCP server, or broker
sidecar is launched. UI actions that enqueue work cannot execute without workers.

| Resource | Configuration |
| --- | --- |
| Compose project | `alphabot-nick-mgmt001` |
| VM | `mgmt001`, 2 CPUs, 2 GiB RAM, 16 GiB sparse disk |
| Database | PostgreSQL 16, `127.0.0.1:55432` |
| Database / role | `alphabot_mgmt001` / `alphabot_mgmt001` |
| Redis | Redis 7, password protected, `127.0.0.1:56379/0` |
| Network / volumes | Compose-project scoped bridge and dedicated volumes |
| VM host mounts | None; SSH agent forwarding disabled |
| VM forwarding | Database/cache only, plus Lima's own loopback control ports |
| Secrets | Generated `.env.management.local`, mode `0600`, ignored by Git |
| Runtime and VM state | `.tools/lima-runtime`, `.tools/lima-state` (ignored) |
| Logs and PID | `.tools/local-lab/web.log`, `.tools/local-lab/web.json` |
| Image download cache | Standard user cache, `~/Library/Caches/lima` |

The launcher drops inherited connection strings and broker environment variables.
It rejects edited target URLs, unknown lab environment variables, and competing
Next.js `.env` files. Prisma commands receive the pinned local URL explicitly,
and the database name, role, and major version are checked before schema changes.
Do not use the repository's ordinary `db:*`, `dev`, or `docker:up` commands for
this lab. Those commands do not have these target restrictions and some start workers.

To apply reviewed additive schema changes to this lab only:

```sh
node scripts/local-lab.mjs schema
```

The launcher never passes `--accept-data-loss`, `--force-reset`, removes volumes,
or drops databases. If Prisma requires destructive changes, stop and review them.
`down` preserves all lab data. It never stops another project's runtime.

The smoke test checks database-backed health, unauthenticated access controls,
registration, credentials login/session, authenticated Campus/Office pages,
paper/live state, the untouched $100k paper book, stopped bots, kill switches,
and Redis connectivity. It reuses its account on subsequent runs to verify persistence. Its
account is saved in `.tools/local-lab/smoke-account.json` with mode `0600`.

Application change: `apps/web/src/app/api/v1/auth/register/route.ts` explicitly
enables the new user's kill switch only when `ALPHABOT_LOCAL_LAB=1`. Outside this
lab, the existing registration default is retained. Infrastructure and launch
logic are separate from the original Compose stack; no management layer is added.

Limitations: this setup is for one developer's localhost use. It does not test
worker execution or brokerage integration. Database/cache images are pinned by
digest; update them explicitly when reviewing security updates. Do not copy
broker credentials or a shared database into this lab.

Verified on November 22, 2026: PostgreSQL 16.16 and Redis 7.4.12 healthy;
Prisma schema applied; HTTP registration, login, session, Campus, Office, and
paper-book checks passed; web TypeScript check and `git diff --check` passed.
Full shutdown/restart retained the test account and paper book. Inherited URL
overrides were ignored, and an edited database port was rejected before a schema
operation. No worker or sidecar was launched. Browser automation was unavailable;
the UI was checked through authenticated HTTP responses, not visual inspection.
The existing Google Fonts request fell back to a local font during development.
