-- Display-only history, separate from the agent's working state.
alter table conversations add column transcript jsonb not null default '[]'::jsonb;
create index orders_owner_recent on orders(owner, (snapshot->>'placed_at') desc, id desc);
