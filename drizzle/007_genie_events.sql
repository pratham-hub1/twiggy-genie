-- Existing clients may still have pre-upgrade commands queued in old tabs.
alter table conversations add column requires_v2 boolean not null default false;
update conversations set requires_v2=true;

create table genie_events (
  owner uuid not null references accounts,
  event_id uuid not null,
  fingerprint text,
  consumed_prompt uuid,
  phase text not null check (phase in ('claimed','editing','approving','placing','cancelling','done')),
  operations uuid[] not null default '{}',
  confirmation text,
  cancellation text,
  primary key(owner,event_id),
  unique(owner,consumed_prompt)
);
create unique index genie_one_inflight on genie_events(owner)
 where phase in ('editing','approving','placing','cancelling');

-- Old conversations keep their bounded history and may have one older first approval.
insert into genie_events(owner,event_id,phase)
select owner, id::uuid, 'done' from conversations
cross join lateral jsonb_array_elements_text(
  coalesce(state->'events','[]'::jsonb) ||
  jsonb_build_array(state#>>'{pending,firstEvent}')
) as known(id)
where id is not null
on conflict do nothing;
