-- Supabase only. Enable Cron first. Run once as the database owner.
-- Named schedules can be reapplied without creating duplicate jobs.
begin;
select cron.schedule('twiggy-simulator', '2 seconds', $job$
  -- Use each order's pinned clock, never the current deployment defaults.
  -- Lock before computing the transition so cancellation cannot be reversed.
  with active as materialized (
    select id, status, (snapshot->>'placed_at')::timestamptz as placed, schedule
    from public.orders where status not in ('DELIVERED', 'CANCELLED')
    for update skip locked
  ), due as (
    select a.*, step.i, array['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'] as stages
    from active a
    cross join lateral (
      select max(i) as i from generate_subscripts(a.schedule, 1) as s(i)
      where a.placed + a.schedule[i] * interval '1 millisecond' <= statement_timestamp()
    ) step
  )
  update public.orders o set status = d.stages[d.i],
    updated = to_char((d.placed + d.schedule[d.i] * interval '1 millisecond') at time zone 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from due d where o.id = d.id and o.status = d.status
    and d.i > array_position(d.stages, d.status);
$job$);

-- Match cleanupOperations. Keep the minimal keys that prevent repeat edits.
select cron.schedule('twiggy-receipts', '*/15 * * * *', $job$
  update public.cart_operations set command=null, binding=null, result=null,
    status=case when status='pending' then 'fenced' else status end,
    decided=coalesce(decided,floor(extract(epoch from statement_timestamp())*1000)::bigint)
    where command is not null and coalesce(decided,registered) <=
      floor(extract(epoch from statement_timestamp())*1000)::bigint - 86400000;
  delete from public.receipts r where r.expires<=clock_timestamp()
    and (r.command ? 'expected_selection' or
      (r.command ? 'operation_id' and exists (
        select 1 from public.cart_operations o where o.owner=r.owner
          and r.command=jsonb_build_object('operation_id',o.id)
      )));
$job$);

-- Independent transaction so conversation locks never overlap operation locks.
select cron.schedule('twiggy-offers', '*/15 * * * *', $job$
  update public.conversations set state=state-'revisionOffer'
    where state ? 'revisionOffer'
      and jsonb_typeof(state#>'{revisionOffer,question,expires}')='number'
      and state#>'{revisionOffer,question,expires}' <=
          to_jsonb(floor(extract(epoch from statement_timestamp())*1000)::bigint);
$job$);

-- Frequent ticks otherwise retain 43,200 log rows per day. Only prune
-- completed history for this application's own jobs.
select cron.schedule('twiggy-cron-history', '7 * * * *', $job$
  delete from cron.job_run_details r using cron.job j
    where r.jobid=j.jobid and j.jobname in
      ('twiggy-simulator','twiggy-receipts','twiggy-offers','twiggy-cron-history')
      and r.end_time < now() - interval '6 hours';
$job$);
commit;
