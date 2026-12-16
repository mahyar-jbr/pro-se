-- Keep existing RPC signatures while closing storage access before case deletion.
alter table public.cases
  add column deletion_requested_at timestamptz,
  add column last_upload_reserved_at timestamptz,
  add column deletion_receipt bytea check (octet_length(deletion_receipt) = 32),
  add column purge_attempted_at timestamptz;

grant update (deletion_requested_at, last_upload_reserved_at, deletion_receipt) on public.cases to authenticated;
create index cases_requested_deletion_idx on public.cases (deletion_requested_at) where deletion_requested_at is not null;

-- Forms minted by an older revision before this migration may still be outstanding.
update public.cases c set last_upload_reserved_at = clock_timestamp()
where exists (select 1 from public.exhibits e where e.case_id = c.id and e.s3_key is not null);

create table private.completed_case_deletions (
  receipt bytea primary key check (octet_length(receipt) = 32),
  expires_at timestamptz not null
);
alter table private.completed_case_deletions enable row level security;
revoke all on private.completed_case_deletions from public, anon, authenticated, service_role;

-- An opaque, proof-keyed receipt tolerates a lost HTTP reply without keeping the
-- case or owner ID. It is usable by its original caller for one day.
create function private.remember_case_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.completed_case_deletions (receipt, expires_at)
    values (old.deletion_receipt, clock_timestamp() + interval '24 hours');
  return old;
end
$$;
revoke all on function private.remember_case_deletion() from public, anon, authenticated, service_role;
create trigger remember_case_deletion after delete on public.cases
  for each row when (old.deletion_receipt is not null) execute function private.remember_case_deletion();

create function private.has_case_deletion_receipt(p_receipt bytea) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.completed_case_deletions d
    where d.receipt = p_receipt and d.expires_at > statement_timestamp());
$$;
revoke all on function private.has_case_deletion_receipt(bytea) from public, anon, authenticated, service_role;
grant execute on function private.has_case_deletion_receipt(bytea) to authenticated;

-- Wait for 5-minute forms, the API's 30-second invocation window for signing,
-- and a buffer for a transfer already in progress. S3 events also clean up
-- uploads that complete later. An evidence read may have a 60-second lease.
create function private.case_storage_wait(p_case public.cases) returns integer
language sql volatile security invoker set search_path = '' as $$
  select greatest(0, ceil(extract(epoch from (greatest(
    p_case.last_upload_reserved_at + interval '6 minutes',
    (select max(e.read_claim_until) from public.exhibits e where e.case_id = p_case.id)
  ) - clock_timestamp()))))::integer;
$$;
revoke all on function private.case_storage_wait(public.cases) from public, anon, authenticated, service_role;
grant execute on function private.case_storage_wait(public.cases) to authenticated;

create function public.begin_owned_case_deletion(p_case_id uuid, p_proof text) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  selected public.cases;
  receipt bytea;
  wait_seconds integer;
begin
  perform private.authorize_write(p_proof);
  receipt := sha256(convert_to(jsonb_build_array(auth.uid(), p_case_id, p_proof)::text, 'UTF8'));
  select c.* into selected from public.cases c where c.id = p_case_id and c.user_id = (select auth.uid())
    for no key update;
  if not found or selected.delete_after <= clock_timestamp() then
    if private.has_case_deletion_receipt(receipt) then return jsonb_build_object('status', 'deleted'); end if;
    return null;
  end if;
  if selected.deletion_receipt is distinct from receipt then
    update public.cases c set deletion_requested_at = coalesce(c.deletion_requested_at, clock_timestamp()),
      deletion_receipt = receipt where c.id = p_case_id returning c.* into selected;
  end if;
  wait_seconds := private.case_storage_wait(selected);
  return case when wait_seconds > 0 then jsonb_build_object('status', 'waiting', 'retryAfter', wait_seconds)
    else jsonb_build_object('status', 'ready') end;
end
$$;

create function public.finish_owned_case_deletion(p_case_id uuid, p_proof text) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
declare
  selected public.cases;
  receipt bytea;
begin
  perform private.authorize_write(p_proof);
  receipt := sha256(convert_to(jsonb_build_array(auth.uid(), p_case_id, p_proof)::text, 'UTF8'));
  select c.* into selected from public.cases c where c.id = p_case_id and c.user_id = (select auth.uid())
    for no key update;
  if not found then return private.has_case_deletion_receipt(receipt); end if;
  if selected.delete_after <= clock_timestamp() or selected.deletion_requested_at is null
    or selected.deletion_receipt is distinct from receipt or private.case_storage_wait(selected) > 0 then return false; end if;
  delete from public.cases c where c.id = selected.id and c.user_id = (select auth.uid());
  return found;
end
$$;

revoke all on function public.begin_owned_case_deletion(uuid, text), public.finish_owned_case_deletion(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.begin_owned_case_deletion(uuid, text), public.finish_owned_case_deletion(uuid, text) to authenticated;

-- Service-only, bounded cleanup. Concurrent guest starts skip locked rows.
create function public.purge_expired_guests() returns integer
language sql volatile security invoker set search_path = '' as $$
  with candidates as (
    select c.id from public.cases c where c.user_id is null and c.delete_after <= statement_timestamp()
    order by c.delete_after, c.id limit 20 for update skip locked
  ), deleted as (
    delete from public.cases c using candidates p where c.id = p.id and c.user_id is null
      and c.delete_after <= statement_timestamp() returning c.id
  )
  select count(*)::integer from deleted;
$$;

-- Return only the fields needed to address storage. The private housekeeping
-- writes are scoped to a bounded set of eligible rows; no new service table grants.
create function public.take_due_case_deletions() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  targets jsonb;
begin
  delete from private.completed_case_deletions d where d.receipt in (
    select r.receipt from private.completed_case_deletions r where r.expires_at <= statement_timestamp()
    order by r.expires_at limit 100
  );
  with candidates as (
    select c.id from public.cases c
    where c.user_id is not null and (c.delete_after <= statement_timestamp() or c.deletion_requested_at is not null)
      and (c.purge_attempted_at is null or c.purge_attempted_at < statement_timestamp() - interval '1 minute')
      and private.case_storage_wait(c) = 0
    order by c.purge_attempted_at asc nulls first, least(c.delete_after, c.deletion_requested_at), c.id
    limit 5 for no key update skip locked
  ), picked as (
    update public.cases c set purge_attempted_at = clock_timestamp() from candidates p
      where c.id = p.id returning c.id, c.user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('caseId', id, 'userId', user_id)), '[]'::jsonb)
    into targets from picked;
  return targets;
end
$$;

create function public.finish_due_case_deletion(p_case_id uuid, p_user_id text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  selected public.cases;
begin
  select c.* into selected from public.cases c where c.id = p_case_id and c.user_id = p_user_id
    and (c.delete_after <= statement_timestamp() or c.deletion_requested_at is not null)
    for no key update;
  if not found or private.case_storage_wait(selected) > 0 then return false; end if;
  delete from public.cases c where c.id = selected.id and c.user_id = p_user_id;
  return found;
end
$$;

-- S3 invokes the service directly for completed writes, including a late POST.
-- The check returns no case fields and does not authorize storage for a closing case.
create function public.case_accepts_storage(p_case_id uuid, p_user_id text) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
declare
  selected public.cases;
begin
  -- Serialize the storage decision with a last-minute retention extension.
  select c.* into selected from public.cases c where c.id = p_case_id and c.user_id = p_user_id
    for no key update;
  return found and selected.deletion_requested_at is null and selected.delete_after > clock_timestamp();
end
$$;

revoke all on function public.purge_expired_guests(), public.take_due_case_deletions(),
  public.finish_due_case_deletion(uuid, text), public.case_accepts_storage(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.purge_expired_guests(), public.take_due_case_deletions(),
  public.finish_due_case_deletion(uuid, text), public.case_accepts_storage(uuid, text) to service_role;

-- Retain the SB-33 signatures for the previously deployed Lambda.
create or replace function shadowbox_evidence.lock_case(p_case_id uuid) returns text
language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id text;
  deadline timestamptz;
begin
  if current_user <> 'authenticated' or current_setting('shadowbox.via_api', true) is distinct from 'on' then
    return null;
  end if;
  select c.user_id, c.delete_after into owner_id, deadline
  from public.cases c
  where c.id = p_case_id and c.user_id = (select auth.uid()) and c.consent_at is not null
    and c.deletion_requested_at is null and c.delete_after > statement_timestamp()
  for no key update;
  if not found or deadline <= clock_timestamp() then return null; end if;
  return owner_id;
end
$$;

create or replace function public.reserve_evidence_upload(p_case_id uuid, p_content_type text, p_bytes integer, p_sha256 text, p_proof text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id text;
  exhibit_id uuid;
  exhibit_number integer;
  deadline timestamptz;
  existing_type text;
  existing_bytes integer;
  suffix text;
begin
  perform private.authorize_write(p_proof);
  owner_id := shadowbox_evidence.lock_case(p_case_id);
  if owner_id is null then return null; end if;
  suffix := case p_content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'image/webp' then 'webp' when 'application/pdf' then 'pdf' end;
  if suffix is null or p_bytes is null or p_bytes not between 1 and 10485760
    or p_sha256 is null or p_sha256 !~ '^[A-Za-z0-9+/]{43}=$' or owner_id !~ '^[A-Za-z0-9_-]+$' then
    raise invalid_parameter_value using message = 'Invalid evidence upload.';
  end if;

  select x.id, x.number, x.content_type, x.upload_bytes into exhibit_id, exhibit_number, existing_type, existing_bytes
  from public.exhibits x where x.case_id = p_case_id and x.upload_sha256 = p_sha256;
  if found then
    if existing_type <> p_content_type or existing_bytes <> p_bytes then
      return jsonb_build_object('status', 'mismatch');
    end if;
  else
    if (select count(*) from public.exhibits where case_id = p_case_id) >= 10 then
      return jsonb_build_object('status', 'full');
    end if;
    exhibit_id := gen_random_uuid();
    insert into public.exhibits (id, case_id, title, s3_key, content_type, upload_bytes, upload_sha256)
    values (exhibit_id, p_case_id, 'Untitled', 'cases/' || owner_id || '/' || p_case_id::text ||
      '/exhibits/' || exhibit_id::text || '.' || suffix, p_content_type, p_bytes, p_sha256)
    returning number into exhibit_number;
  end if;
  update public.cases c set last_upload_reserved_at = clock_timestamp()
    where c.id = p_case_id returning c.delete_after into deadline;
  return jsonb_build_object('status', 'reserved', 'exhibitId', exhibit_id, 'exhibitNumber', exhibit_number,
    'deleteAfter', deadline);
end
$$;

-- Keep guest creation and stale-guest pruning in one transaction.
create or replace function public.create_sample_guest(token_digest bytea, sample jsonb)
returns jsonb
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  new_case_id uuid;
  expires_at timestamptz;
  exhibit record;
  assigned_number integer;
  timeline_event record;
  related_exhibit_id uuid;
begin
  if sample->>'version' is distinct from '1'
    or jsonb_array_length(sample->'exhibits') is distinct from 6
    or jsonb_array_length(sample->'events') is distinct from 7 then
    raise check_violation using message = 'Invalid sample case seed.';
  end if;

  perform public.purge_expired_guests();

  insert into public.cases (user_id, guest_token_hash, type, title, hearing_date, details, notes)
  values (null, token_digest, sample #>> '{case,type}', sample #>> '{case,title}',
    (sample #>> '{case,hearingDate}')::date, sample #> '{case,details}', sample #>> '{case,notes}')
  returning id, delete_after into new_case_id, expires_at;

  for exhibit in
    select * from jsonb_to_recordset(sample->'exhibits')
      as seed(number integer, title text, date date, "maskedText" text)
    order by number
  loop
    insert into public.exhibits (case_id, title, doc_date, masked_text, status)
    values (new_case_id, exhibit.title, exhibit.date, exhibit."maskedText", 'read')
    returning number into assigned_number;

    if assigned_number is distinct from exhibit.number then
      raise check_violation using message = 'Invalid sample exhibit number.';
    end if;
  end loop;

  for timeline_event in
    select * from jsonb_to_recordset(sample->'events') as seed(date date, what text, "exhibitNumber" integer)
  loop
    related_exhibit_id := null;
    if timeline_event."exhibitNumber" is not null then
      select id into related_exhibit_id from public.exhibits
        where case_id = new_case_id and number = timeline_event."exhibitNumber";
      if not found then
        raise check_violation using message = 'A sample event refers to an unknown exhibit.';
      end if;
    end if;

    insert into public.events (case_id, event_date, what, exhibit_id, source, approved)
    values (new_case_id, timeline_event.date, timeline_event.what, related_exhibit_id, 'ai', false);
  end loop;

  return jsonb_build_object('sampleCaseId', new_case_id, 'expiresAt', expires_at);
end
$$;

-- Use the existing Toronto retention trigger for the one-time extension.
create or replace function public.edit_owned_case(p_case_id uuid, p_changes jsonb, p_proof text default null) returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  saved public.cases;
  extend_requested boolean;
  next_hearing date;
begin
  perform private.authorize_write(p_proof);
  if jsonb_typeof(p_changes) is distinct from 'object'
    or p_changes - array['title', 'hearingDate', 'details', 'notes', 'extendDelete'] <> '{}'::jsonb then
    raise invalid_parameter_value using message = 'Invalid case changes.';
  end if;

  extend_requested := p_changes ? 'extendDelete';
  if extend_requested and p_changes->'extendDelete' is distinct from 'true'::jsonb then
    raise invalid_parameter_value using message = 'Invalid case extension.';
  end if;
  select c.* into saved from public.cases c
    where c.id = p_case_id and c.user_id = (select auth.uid()) and c.deletion_requested_at is null
    for no key update;
  if not found or saved.delete_after <= clock_timestamp() then return null; end if;
  next_hearing := case when p_changes ? 'hearingDate' then (p_changes->>'hearingDate')::date else saved.hearing_date end;
  if extend_requested and (saved.retention_extended or next_hearing is null
    or next_hearing <= (saved.delete_after at time zone 'America/Toronto')::date) then
    return jsonb_build_object('ineligibleExtension', true);
  end if;

  update public.cases c set
    title = case when p_changes ? 'title' then p_changes->>'title' else c.title end,
    hearing_date = next_hearing,
    retention_extended = c.retention_extended or extend_requested,
    details = case when p_changes ? 'details' then p_changes->'details' else c.details end,
    notes = case when p_changes ? 'notes' then p_changes->>'notes' else c.notes end
    where c.id = p_case_id and c.user_id = (select auth.uid()) and c.delete_after > statement_timestamp()
    returning c.* into saved;

  if not found then return null; end if;
  return private.case_management_summary(saved);
end
$$;

-- A pending case stays visible for retries, but neither the old nor new API can
-- mint a download from its exhibit projection. Both require contentType to sign.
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
      'tenantName', c.details->>'tenantName', 'landlordName', c.details->>'landlordName'),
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
        'source', e.source, 'approved', e.approved, 'exhibitNumber', x.number) order by e.event_date, e.id)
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
