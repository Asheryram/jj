## Deploying (Shiplet)

Every pull request is deployed as a preview at its own address. A comment on the PR (marked
`<!-- infra-preview:jkbk -->`) says **Preview ready** with the links, or **Preview failed** with the reason and the
last lines of server output. Fix the cause in the same PR and push again; the comment updates.

- `.infradeploy/infra.yml` describes the services. A new required environment variable goes in `required_env` in the
  same PR; a person sets its value in Shiplet. Never commit secrets.
- Need a database? Declare it under the service's `databases:` with `auto_create: [preview]`. Schema changes are
  Prisma migrations: the API's entrypoint applies them before it serves, so there is no `migrate:` step.
- Previews sit behind a sign-in. To test one from a script, ask a person for an access token and send it as the
  `X-Preview-Token` header.
- Don't edit `.github/workflows/shiplet.yml` unless the task is about CI itself.
