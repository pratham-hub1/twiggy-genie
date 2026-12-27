-- Existing event IDs remain spent. Never infer an answer from historical consumption.
alter table genie_events add column reply_kind text
  check (reply_kind is null or
    (consumed_prompt is not null and reply_kind in ('choice','switch','decline','confirm','extra')));
