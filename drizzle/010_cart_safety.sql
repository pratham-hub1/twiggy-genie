-- Separate web-confirmed safety from ordinary MCP-editable request filters.
alter table drafts add column safety jsonb not null default '[]'
  check (jsonb_typeof(safety) = 'array');
