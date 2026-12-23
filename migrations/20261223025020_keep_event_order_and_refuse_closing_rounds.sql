-- SB-134: events on the same day keep the order they were added in. They were sorted by their random ID,
-- so they changed places on every save. SB-136: a case that's waiting for its files to be deleted can't
-- start a round or have its timeline changed. Each function below is its current definition with only that
-- changed. Signatures, grants and response shapes stay the same, so the API can be deployed before or after.

-- An event's place among those added to its own case. One counter for the whole table would let owners see how
-- busy other cases are, from the gaps between their own numbers. Rows already here are numbered as they're
-- stored, the closest there is to the order of their last save.
alter table public.events add column added_seq integer;
update public.events e set added_seq = stored.place
  from (select id, row_number() over (partition by case_id order by ctid) as place from public.events) stored
  where stored.id = e.id;
alter table public.events alter column added_seq set not null,
  add constraint events_case_added_seq_key unique (case_id, added_seq);

-- Gives each new event the next number in its case. Whatever adds events to a case holds the case's lock or has
-- only just created it, and the constraint above refuses the same number twice. The grants on inserts and updates
-- name their columns, and this isn't one of them, so its readers can see the number and nobody can set it.
create function private.number_event() returns trigger
language plpgsql volatile security invoker set search_path = '' as $$
begin
  new.added_seq := (select coalesce(max(e.added_seq), 0) + 1 from public.events e where e.case_id = new.case_id);
  return new;
end
$$;
revoke all on function private.number_event() from public, anon, authenticated, service_role;
create trigger number_event before insert on public.events for each row execute function private.number_event();

create or replace function public.read_case_snapshot(case_id uuid, token_digest bytea default null)
returns jsonb
language plpgsql stable security invoker
set search_path = ''
as $$
begin
  if current_user = 'service_role' then
    if not public.owns_sample_guest_case(token_digest, case_id) then return null; end if;
  elsif current_user <> 'authenticated' or token_digest is not null then
    return null;
  end if;

  -- The stable function uses one snapshot for authorization and the read.
  -- For authenticated callers, both the parent and the child reads run under RLS.
  return (select jsonb_strip_nulls(jsonb_build_object(
    'id', c.id, 'type', c.type, 'title', c.title, 'hearingDate', c.hearing_date,
    'details', jsonb_build_object('fileNumber', c.details->>'fileNumber', 'unitAddress', c.details->>'unitAddress',
      'tenantName', c.details->>'tenantName', 'landlordName', c.details->>'landlordName',
      'plaintiffName', c.details->>'plaintiffName', 'defendantName', c.details->>'defendantName'),
    'notes', c.notes, 'deleteAfter', c.delete_after,
    'canExtendDelete', c.user_id is not null and c.deletion_requested_at is null and not c.retention_extended
      and coalesce(c.hearing_date > (c.delete_after at time zone 'America/Toronto')::date, false),
    'exhibits', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'title', x.title,
        'date', x.doc_date, 'status', x.status,
        'contentType', case when c.deletion_requested_at is null then x.content_type end, 'failReason', x.fail_reason) order by x.number)
      from public.exhibits x where x.case_id = c.id
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'date', e.event_date, 'what', e.what,
        'source', e.source, 'approved', e.approved, 'exhibitNumber', x.number) order by e.event_date, e.added_seq)
      from public.events e left join public.exhibits x on (x.case_id, x.id) = (e.case_id, e.exhibit_id)
      where e.case_id = c.id
    ), '[]'::jsonb),
    'rounds', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'startedAt', r.started_at, 'clarity', r.clarity, 'checks', r.checks)
        order by r.started_at, r.id)
      from public.rounds r where r.case_id = c.id
    ), '[]'::jsonb)
  ))
  from public.cases c
  where c.id = read_case_snapshot.case_id);
end
$$;

create or replace function public.replace_case_timeline(case_id uuid, events jsonb, token_digest bytea default null, p_proof text default null)
returns jsonb
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  deadline timestamptz;
  inserted_count integer;
  timeline jsonb;
begin
  -- Serialize replacements for the authorized case and recheck expiry after any wait.
  if current_user = 'authenticated' and token_digest is null then
    perform private.authorize_write(p_proof);
    select c.delete_after into deadline from public.cases c
      where c.id = replace_case_timeline.case_id and c.user_id = (select auth.uid())
        and c.deletion_requested_at is null and c.delete_after > statement_timestamp()
      for no key update;
  elsif current_user = 'service_role' and p_proof is null then
    select c.delete_after into deadline from public.cases c
      where c.id = replace_case_timeline.case_id and c.user_id is null
        and c.guest_token_hash = token_digest and c.delete_after > statement_timestamp()
      for no key update;
  else
    return null;
  end if;
  if not found or deadline <= clock_timestamp() then return null; end if;

  if jsonb_typeof(events) is distinct from 'array' then
    raise invalid_parameter_value using message = 'Expected a timeline event array.';
  end if;
  if jsonb_array_length(events) > 200 or exists (
    select 1 from jsonb_array_elements(events) as event where char_length(event->>'what') > 2000
  ) then
    raise invalid_parameter_value using message = 'The timeline exceeds its size limits.';
  end if;

  delete from public.events e where e.case_id = replace_case_timeline.case_id;

  with inserted as (
    insert into public.events (case_id, event_date, what, exhibit_id, source, approved)
    select replace_case_timeline.case_id, e.date, e.what, x.id, e.source, e.approved
    from rows from (jsonb_to_recordset(events) as (date date, what text, source text, approved boolean, "exhibitNumber" integer))
      with ordinality as e(date, what, source, approved, "exhibitNumber", place)
    left join public.exhibits x on x.case_id = replace_case_timeline.case_id and x.number = e."exhibitNumber"
    where e."exhibitNumber" is null or x.id is not null
    order by e.place
    returning id, event_date, what, source, approved, exhibit_id, added_seq
  )
  select count(*), coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', e.id, 'date', e.event_date, 'what', e.what, 'source', e.source, 'approved', e.approved,
    'exhibitNumber', x.number)) order by e.event_date, e.added_seq), '[]'::jsonb)
  into inserted_count, timeline
  from inserted e left join public.exhibits x on x.case_id = replace_case_timeline.case_id and x.id = e.exhibit_id;

  if inserted_count <> jsonb_array_length(events) then
    raise foreign_key_violation using message = 'A timeline event refers to an exhibit outside this case.';
  end if;
  return jsonb_build_object('timeline', timeline);
end
$$;

create or replace function shadowbox_evidence.saved_read(p_exhibit_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'status', x.status, 'caseId', x.case_id, 'deleteAfter', c.delete_after,
    'read', jsonb_build_object(
      'exhibit', jsonb_strip_nulls(jsonb_build_object('id', x.id, 'number', x.number, 'title', x.title,
        'date', x.doc_date, 'status', x.status, 'contentType', x.content_type, 'failReason', x.fail_reason)),
      'summary', coalesce(x.read_summary, ''),
      'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'date', e.event_date, 'what', e.what,
        'source', e.source, 'approved', e.approved, 'exhibitNumber', x.number) order by e.event_date, e.added_seq)
        from public.events e where e.case_id = x.case_id and e.exhibit_id = x.id), '[]'::jsonb)
    )
  )
  from public.exhibits x join public.cases c on c.id = x.case_id where x.id = p_exhibit_id;
$$;

create or replace function public.finish_evidence_read(p_exhibit_id uuid, p_claim_id uuid, p_proof text, p_result jsonb, p_failure text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  parent_id uuid;
  x record;
begin
  perform private.authorize_write(p_proof);
  select e.case_id into parent_id from public.exhibits e where e.id = p_exhibit_id and e.upload_sha256 is not null;
  if not found or shadowbox_evidence.lock_case(parent_id) is null then return null; end if;
  select e.status, e.read_claim, e.read_claim_until into x
    from public.exhibits e where e.id = p_exhibit_id and e.case_id = parent_id;
  if not found then return null; end if;
  if x.status = 'read' then return shadowbox_evidence.saved_read(p_exhibit_id); end if;
  if x.read_claim is distinct from p_claim_id or x.read_claim_until is null or x.read_claim_until <= clock_timestamp() then
    return jsonb_build_object('status', 'pending');
  end if;

  if p_failure is not null then
    if p_result is not null or p_failure not in ('too_many_pages', 'unreadable', 'network') then
      raise invalid_parameter_value using message = 'Invalid evidence failure.';
    end if;
    update public.exhibits set status = 'failed', fail_reason = p_failure, read_claim = null, read_claim_until = null
      where id = p_exhibit_id;
  else
    if jsonb_typeof(p_result) is distinct from 'object' or jsonb_typeof(p_result->'events') is distinct from 'array'
      or jsonb_typeof(p_result->'title') is distinct from 'string' or length(p_result->>'title') not between 1 and 200
      or jsonb_typeof(p_result->'summary') is distinct from 'string' or length(p_result->>'summary') not between 1 and 600
      or jsonb_typeof(p_result->'maskedText') is distinct from 'string' or length(p_result->>'maskedText') > 1500 then
      raise invalid_parameter_value using message = 'Invalid evidence result.';
    end if;
    if jsonb_array_length(p_result->'events') > 20 or exists (
      select 1 from jsonb_array_elements(p_result->'events') e
      where jsonb_typeof(e->'what') is distinct from 'string' or length(e->>'what') not between 1 and 400
        or jsonb_typeof(e->'date') is distinct from 'string' or e->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    ) then raise invalid_parameter_value using message = 'Invalid evidence events.'; end if;

    update public.exhibits set title = p_result->>'title', doc_date = (p_result->>'date')::date,
      masked_text = p_result->>'maskedText', read_summary = p_result->>'summary',
      status = 'read', fail_reason = null, read_claim = null, read_claim_until = null where id = p_exhibit_id;
    -- Reading only adds new suggestions. Leave existing events intact and keep the
    -- timeline within the 200 rows that the approval route can save. A day's events
    -- go in the order the file gives them.
    insert into public.events (case_id, event_date, what, exhibit_id, source, approved)
    select parent_id, e.date, e.what, p_exhibit_id, 'ai', false
    from rows from (jsonb_to_recordset(p_result->'events') as (date date, what text)) with ordinality as e(date, what, place)
    where not exists (select 1 from public.events existing where existing.case_id = parent_id
      and existing.exhibit_id = p_exhibit_id and existing.event_date = e.date and existing.what = e.what)
    group by e.date, e.what
    order by e.date, min(e.place)
    limit greatest(0, 200 - (select count(*) from public.events where case_id = parent_id));
  end if;
  return shadowbox_evidence.saved_read(p_exhibit_id);
end
$$;

-- Only a signed-in person's case can be waiting. A guest can't delete theirs: it expires.
create or replace function public.start_hearing_round(case_id uuid, mode text, step jsonb,
  token_digest bytea default null, p_proof text default null, guest_ip_key bytea default null)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  deadline timestamptz;
  new_round_id uuid;
begin
  if current_user = 'authenticated' and token_digest is null and guest_ip_key is null then
    perform private.authorize_write(p_proof);
    select c.delete_after into deadline from public.cases c
      where c.id = start_hearing_round.case_id and c.user_id = (select auth.uid())
        and c.deletion_requested_at is null and c.delete_after > statement_timestamp()
      for no key update;
  elsif current_user = 'service_role' and p_proof is null and octet_length(guest_ip_key) = 32 then
    select c.delete_after into deadline from public.cases c
      where c.id = start_hearing_round.case_id and c.user_id is null
        and c.guest_token_hash = token_digest and c.delete_after > statement_timestamp()
      for no key update;
  else
    return null;
  end if;
  if not found or deadline <= clock_timestamp() then return null; end if;

  if not exists (select 1 from public.events e where e.case_id = start_hearing_round.case_id and e.approved) then
    return jsonb_build_object('status', 'unapproved');
  end if;
  if current_user = 'service_role' then
    if (select count(*) from public.rounds r where r.case_id = start_hearing_round.case_id) >= 5 then
      return jsonb_build_object('status', 'guest_limit');
    end if;
    perform shadowbox_rate_limits.count_guest_round(guest_ip_key);
  else
    perform shadowbox_rate_limits.count_user_round();
  end if;
  if deadline <= clock_timestamp() then
    raise sqlstate 'SB541' using message = 'Case expired while waiting to open a round.';
  end if;

  insert into public.rounds (case_id, mode, phase)
    values (start_hearing_round.case_id, start_hearing_round.mode, step->>'phase')
    returning id into new_round_id;
  insert into public.turns (round_id, seq, speaker, question_id, bank_item_id, text)
    select new_round_id, reply.seq, reply.speaker,
      case when reply.speaker = 'adjudicator' then reply."questionId" end,
      case when reply.speaker = 'other_side' then reply."questionId" end, reply.text
    from jsonb_to_recordset(step->'replies') as reply(seq integer, speaker text, "questionId" text, text text);
  if (step->>'roundDone')::boolean then
    update public.rounds set closed_at = statement_timestamp() where id = new_round_id;
  end if;
  return jsonb_build_object('status', 'saved', 'response', step || jsonb_build_object('roundId', new_round_id));
exception
  -- If either quota fails, undo all changes in this opening, including the first increment.
  when sqlstate 'SB540' then return jsonb_build_object('status', 'daily_limit');
  when sqlstate 'SB541' then return null;
end
$$;
