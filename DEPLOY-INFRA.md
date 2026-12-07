# Deploying with Shiplet

This repository deploys as **two services**: the Vite frontend (`web`) and the NestJS API (`api`), built from `frontend/`
and `backend/`. Shiplet reads `.infradeploy/infra.yml`; `.github/workflows/shiplet.yml` builds both images and asks Shiplet
to deploy them. The frontend gets the matching environment's API address at start-up, so one image serves every
environment.

## One-time setup (in https://shiplet.yramz.site)

1. **Add the project:** name `jkbk` (the `name:` in `infra.yml`), repo `Asheryram/jj`.
2. **Choose what deploys** (project → Settings → What deploys). Start with pull request previews only, and maybe
   `develop`. Move production here only after previews have run well for a while: production takes live payments.
3. **Set the secrets** (project → Variables). A deploy waits, with the missing names shown, until the required ones
   exist. Paste them in one go with "Paste several", one `NAME=value` per line:

   | Variable | Previews | develop / staging | prod |
   |---|---|---|---|
   | `JWT_SECRET` | random, 32+ characters | random, 32+ characters | its own random, 32+ characters |
   | `SUPERADMIN_EMAIL` | your address | your address | the operator's address |
   | `PAYSTACK_SECRET_KEY` | a **test** key | a **test** key | the live key |

   Everything that isn't secret is already in the repo, one `NAME=value` per line, in `.infradeploy/env/`:
   `common.env` for every environment, `<environment>.api.env` for the API in that environment (`NODE_ENV`,
   `JWT_EXPIRES_IN`, `FULFILMENT_DELAY_MS`, `DATAHUB_LIVE`, `GMPL_LIVE`). Shiplet reads them on every deploy; a value set
   in the dashboard wins over the file. Never put a secret in these files: they're in git.
4. **Databases:** every pull request gets its own `DATABASE_URL` and `ANALYTICS_DATABASE_URL` automatically. For
   develop, staging and prod, create them in project → Databases. The API's entrypoint applies the Prisma migrations
   and SQL constraints before it serves traffic.

## Addresses

| Environment | Frontend | API |
| --- | --- | --- |
| Production | `https://jkbk.apps.yramz.site` | `https://api-jkbk.apps.yramz.site` |
| Develop | `https://jkbk-develop.apps.yramz.site` | `https://api-jkbk-develop.apps.yramz.site` |
| Staging | `https://jkbk-staging.apps.yramz.site` | `https://api-jkbk-staging.apps.yramz.site` |
| Preview | `https://jkbk-pr-<number>.apps.yramz.site` | `https://api-jkbk-pr-<number>.apps.yramz.site` |

Previews need a sign-in (who may open them is set in Shiplet → Access); the API's previews stay open, because the
preview page calls the API from the browser. At most 3 previews run at once; closing a pull request removes its preview
and its databases.

For real fulfilment in production, configure the DataHub/GMPL credentials and either Resend or SMTP for emails. Back up
the production databases before accepting live payments here.
