alter table accounts add column destination_revision bigint not null default 0;

-- Serialize destination changes with the account row, including A -> B -> A.
create function bump_destination_revision() returns trigger language plpgsql as $$
begin
  if (new.profile->'city',new.profile->'address',coalesce(new.profile->'coordinates','null'::jsonb))
     is distinct from
     (old.profile->'city',old.profile->'address',coalesce(old.profile->'coordinates','null'::jsonb))
  then new.destination_revision := old.destination_revision + 1;
  end if;
  return new;
end $$;
create trigger account_destination before update of profile on accounts
for each row execute function bump_destination_revision();

create table cart_operations(
 owner uuid not null references accounts,
 id uuid not null,
 status text not null check(status in ('pending','committed','fenced')),
 command jsonb,
 binding jsonb,
 result jsonb,
 registered bigint not null default floor(extract(epoch from clock_timestamp())*1000),
 decided bigint,
 primary key(owner,id),
 check ((status='pending')=(decided is null))
);
create index cart_operations_cleanup on cart_operations(coalesce(decided,registered)) where command is not null;
