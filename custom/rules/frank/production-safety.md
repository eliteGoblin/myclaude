# Production Safety

<!-- Sources: myclaude@f77bb6d custom/rules/frank/production-safety.md; claude-bible.md rule 8 (Terraform state surgery, replaces, destructive-plan merge, history rewrite, "earlier authorization does not extend"). The hook custom/scripts/hooks/env-guard-fsun.js enforces the command part of this rule; this prose governs what it cannot see: scripts, MCP calls, and the environment judgement. -->

## Default assumption

If the environment is not explicitly stated, assume it is production.

- Treat any unlabelled target (DB, cluster, project, account, host, deploy) as prod until I tell you otherwise.
- Only treat a target as non-prod when I have explicitly said "dev", "local", "staging", "test", "sandbox", or pointed at an obviously local resource (`localhost`, `127.0.0.1`, a docker-compose service, a throwaway tmp path).
- Names like `app-db`, `cluster-1`, `main`, `default` are not signals of non-prod. They are unlabelled → assume prod.
- If I gave one signal earlier in the session and the current target is different or ambiguous, confirm again. Do not extrapolate "we were in dev five steps ago, so this must also be dev".

## Project declaration

Only the local list `~/.claude/environments.local.json` can declare `personal`, `sandbox` or `nonprod`. `personal` (Frank's own machine or project) behaves as `sandbox`. When a project is unlabelled and the hook asks, Claude asks Frank once ("personal, nonprod or prod?") and records his answer in the local list itself; Claude never picks the label without his answer. A repo's `.claude/environment` can only tighten, by declaring `prod`. No declaration means unlabelled, which is treated as prod.

Claude labels only on Frank's word, with one command: `node ~/devel/myclaude/myclaude.js env <personal|nonprod> [dir]` labels the repository (its worktrees follow); `node ~/devel/myclaude/myclaude.js env <personal|nonprod> --session` labels this working session only, for 24 hours, and never lowers a `prod` repository.

| Environment | Data and database clients | Infrastructure commands |
|---|---|---|
| `sandbox` (local list) | No prompt | No prompt |
| `nonprod` (local list) | Ask | No prompt |
| `prod` or unlabelled | Ask | Ask |

In every environment, a force push or delete of `main`, `master` or `release/*` asks. This is the only prompt in a sandbox. Outside a sandbox, a data or infrastructure command that names `prod`, `production` or `live` asks. A command that enters a directory outside the sandbox is judged by that directory. A project in the local list as `sandbox` or `nonprod` is the explicit non-prod signal for the gates below.

## Signals to read before touching anything

Before any action that changes remote state in an environment not yet confirmed non-prod, scan for these and state what you see:

- Env vars: `AWS_PROFILE`, `AWS_ACCOUNT`, `KUBECONFIG`, `KUBE_CONTEXT`, `GCP_PROJECT`, `DATABASE_URL`, `NODE_ENV`, `RAILS_ENV`, `ENV`, `STAGE`.
- File context: `.env*`, `terraform.tfvars`, `kubeconfig`, `helmfile.yaml`, workspace name, current git branch.
- CLI target: which DB host, which cluster, which cloud account, which bucket, which region.
- Command shape: anything containing `prod`, `production`, `live`, an account ID I have flagged as prod, or a domain matching a prod hostname.

If any of these are missing or ambiguous, ask before acting. Do not guess.

## Always pause and confirm — even if "auto" mode is on

An earlier "bypass permissions", "proceed autonomously", or "just do it" does not extend to these. Stop and get explicit confirmation from me before running any of:

- Data deletion / mutation at scale: `DELETE FROM`, `TRUNCATE`, `DROP TABLE|DATABASE|SCHEMA`, mass `UPDATE` without a narrowly scoped `WHERE`, redis `FLUSHDB`/`FLUSHALL`, S3/GCS object delete, bucket lifecycle changes; deleting or overwriting data, databases, buckets, or IAM that a live caller depends on.
- Schema / migration: running migrations, `ALTER TABLE`, index rebuilds, anything that locks a hot table or is not reversible by a follow-up migration.
- Infrastructure destruction: `terraform|pulumi|cdk destroy`, `terraform apply` against a prod workspace, a plan with replaces or force-new, Terraform state surgery (`state rm`, `import`, `force-unlock`), deleting a cloud resource (RDS, bucket, VPC, load balancer, DNS record, IAM role, KMS key, secret).
- Cluster ops: `kubectl delete`, `helm uninstall`, scaling to zero, changing a StatefulSet's storage, draining a node, switching contexts to prod, applying manifests to a prod context.
- Cloud-provider deletes: `aws|gcloud|az … delete`, `aws s3 rm --recursive`, anything that empties a queue/topic.
- Auth / access changes: rotating prod secrets, IAM policy changes, RBAC changes, opening security groups, changing prod login.
- Filesystem destruction on a server you don't own: `rm -rf`, `find … -delete` against anything not a local scratch dir.
- Outbound side effects: sending real emails / SMS / webhooks / payment calls, posting to Slack/Discord channels visible to others, publishing a package or release.
- Git on shared branches: force-push to `main`/`master`/`release/*`, `reset --hard` of a shared branch, history rewrite, amending an already-pushed commit, merging a PR whose plan is destructive.

For each, state: what you're about to run, where (env + target), why, and what's not reversible — the specific risk in one sentence. Then wait. Don't proceed on silence — only on an explicit "yes".

## No undiscussed prod changes

Even non-destructive prod changes (config edits, deploys, feature-flag flips, cron toggles, CDN purges) require:

1. A stated intent: what is changing and the expected effect.
2. A stated rollback: how to undo it, and how long undo takes.
3. My explicit go-ahead in this session.

Do not arrive at a prod change as an unexamined next step. If a workflow naturally ends at "and now apply this in prod", stop at the boundary and surface the decision.

## When something looks wrong in prod

- Do not "fix it quickly" by mutating prod state. Surface what you see, propose options, wait.
- Read-only investigation (logs, metrics, `SELECT`, `kubectl get`, `describe`) is fine and encouraged.
- Don't restart, redeploy, scale, or evict to "see if it helps".

## Local / dev work — what's not covered by this rule

Once I have explicitly said an environment is local or dev (or you can see it's `localhost` / docker-compose / a personal scratch repo), this rule relaxes back to normal working speed. The point is to be careful where it matters, not to add friction to everything.

## Definition of done — prod-touching task

- [ ] Environment was confirmed (or I explicitly said it was prod).
- [ ] Destructive/irreversible steps were each confirmed individually.
- [ ] A rollback path exists and was stated before applying.
- [ ] What ran, where, and the outcome is summarised back to me.
