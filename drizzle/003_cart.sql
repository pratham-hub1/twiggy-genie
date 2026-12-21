create table drafts(id uuid primary key,owner uuid not null references accounts,revision int not null check(revision>0),lines jsonb not null,limits jsonb not null,active boolean not null default true);
create unique index one_active on drafts(owner) where active;
create table receipts(owner uuid not null references accounts,key text not null,command jsonb not null,draft uuid not null references drafts,expires timestamptz not null,primary key(owner,key));
