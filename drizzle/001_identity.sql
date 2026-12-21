create table accounts(owner uuid primary key default gen_random_uuid(),email text unique, password text, profile jsonb not null,check ((email is null)=(password is null)));
create table credentials(digest text primary key,owner uuid not null references accounts,kind text not null check(kind in ('web','bearer')),expires timestamptz not null);
create index by_expiry on credentials(expires);
