# Hosting Twiggy Genie

Use a dedicated Supabase project and a Vercel Hobby project. Check available free usage before enabling traffic. Production credentials must stay separate from development and Git previews.

## Database

Use the existing migrated, seeded project. For a new project, prepare all eleven Drizzle migrations and the catalogue once from a trusted environment. Keep the tables inaccessible to direct Data API roles. Verify RLS, grants and the application migration ledger before serving traffic. The backend uses a trusted server connection and enforces per-user access. Never expose that connection to the browser.

Apply `011_web_history.sql` and record it in `public.migrations` before deploying the history routes. The chat displays up to 30 completed exchanges per account. My Orders shows the latest 30 orders and streams active status changes over SSE.

Enable [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart) on the intended project before applying [cron.sql](cron.sql) once in its SQL editor. This step is separate from the Vercel build. The four named schedules can be applied again to update them. Run them under the database owner. Avoid running a local simulator on the hosted database.

- Every two seconds the simulator advances active orders from their stored schedule. Locked rows wait for the next tick. Tracking and cancellation also reconcile on demand.
- Every 15 minutes two independent jobs clean expired operation data and switch offers. Receipt details expire after 24 hours.
- At minute 7 each hour a job removes completed run history older than six hours for these four jobs only. Monitor database size and cron failures.

Verify registration and recent outcomes without displaying secrets.

```sql
select j.jobname, j.schedule, j.active, max(r.end_time) as last_success
from cron.job j left join cron.job_run_details r
  on r.jobid = j.jobid and r.status = 'succeeded'
where j.jobname in ('twiggy-simulator','twiggy-receipts','twiggy-offers','twiggy-cron-history')
group by j.jobname, j.schedule, j.active;
```

## Vercel

Use the repository root, Node.js 24 and the Other framework preset. [vercel.json](../vercel.json) configures Mumbai, the build command, the static output and a Node function for the API and MCP. The build needs development dependencies. Keep automatic system variables enabled. Keep the production domain publicly reachable for authenticated MCP clients. Limit Git integration and production secrets to the intended project and branch.

| Production variable | Value |
| --- | --- |
| `APP_ORIGIN` | Canonical HTTPS origin including the scheme, without a trailing slash or path |
| `DATABASE_URL` | Supabase transaction pooler URI for the intended database, port 6543, URL-encoded password and verified TLS |
| `GENIE_PROVIDER` | `openai-compatible` |
| `GENIE_ENDPOINT` | `https://integrate.api.nvidia.com/v1/chat/completions` |
| `GENIE_MODEL` | `nvidia/nemotron-3.5-super-vl-120b-a12b` |
| `GENIE_API_KEY` | Private NVIDIA credential |

The hosted pooler connection uses `sslmode=verify-full` and the bundled [Supabase Root 2021 CA](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt). Refresh the public certificate when Supabase rotates its root.

Leave `MCP_INTERNAL_URL`, `PORT` and `TEST_DATABASE_URL` unset. The hosted handler derives the MCP URL from the trusted application origin. Use the same canonical URL in the browser. The function caps its local PostgreSQL pool at two connections per instance. Use the [Supabase connection panel](https://supabase.com/docs/guides/database/connecting-to-postgres) for the project's actual pooler hostname and username.

## Acceptance checks

1. Load the home page and check static assets. Verify that direct visits to approval and safety links load the app.
2. Confirm `/api/mode` reports `openai-compatible`. Verify secure sign-in and a streamed chat response through the canonical domain.
3. Follow the [test token flow](../README.md#test-token) against the deployed origin. Check an unauthenticated MCP request returns 401, then check tool discovery and user isolation with fresh bearers.
4. Verify the profile refusal, selection, preview and checkout flow with synthetic users. Check the status advances even without tracking requests. Verify cancellation timing and review the four cron jobs.
5. Monitor free-tier usage and provider quota. Do not use production credentials for the evaluation runner.

For rollback, restore the previous deployment and check database compatibility. If retiring these schedules, use Supabase Cron to disable only the four Twiggy jobs listed above. Do not delete application data.
