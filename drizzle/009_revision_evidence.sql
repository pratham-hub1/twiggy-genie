-- 008 only allowed the original live replies. A revision must also have
-- evidence of the precise server proposal. No historical answer gains it.
alter table genie_events
  drop constraint genie_events_check,
  add column revision_digest bytea,
  add constraint genie_reply_evidence check (
    case when reply_kind in ('revision','revision_switch') then
      consumed_prompt is not null and revision_digest is not null
      and octet_length(revision_digest)=32
    else revision_digest is null and
      (reply_kind is null or (consumed_prompt is not null and
        reply_kind in ('choice','switch','decline','confirm','extra')))
    end
  );
