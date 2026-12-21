create table conversations(owner uuid primary key references accounts,state jsonb not null,updated timestamptz not null default now());
