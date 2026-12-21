create table restaurants(id text primary key,name text not null,city text not null,cuisine text not null,rating float8 not null,is_open boolean not null,lat float8 not null,lng float8 not null);
create table dishes(id text primary key,restaurant_id text not null references restaurants,name text not null,price numeric(12,2) not null check(price>=0),veg_type text not null,jain_friendly boolean not null,spice_level int not null check(spice_level between 0 and 5),allergens text[] not null,prep_minutes int not null,rating float8 not null);
create index by_restaurant on dishes(restaurant_id);
