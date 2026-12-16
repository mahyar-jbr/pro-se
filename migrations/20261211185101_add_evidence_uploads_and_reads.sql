-- Additive to the deployed schema. The old case snapshot signature and shape are retained.
alter table public.exhibits
  add column content_type text check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  add column fail_reason text check (fail_reason is null or (fail_reason in ('too_many_pages', 'unreadable', 'network') and status = 'failed')),
  add column upload_bytes integer check (upload_bytes between 1 and 10485760),
  add column upload_sha256 text check (upload_sha256 ~ '^[A-Za-z0-9+/]{43}=$'),
  add column read_summary text check (char_length(read_summary) between 1 and 600),
  add column read_claim uuid,
  add column read_claim_until timestamptz,
  add constraint evidence_upload_metadata check (
    (upload_bytes is null and upload_sha256 is null)
    or (upload_bytes is not null and upload_sha256 is not null and content_type is not null and s3_key is not null)
  ),
  add constraint evidence_claim_pair check ((read_claim is null) = (read_claim_until is null));

create unique index exhibits_case_upload_sha256 on public.exhibits (case_id, upload_sha256)
  where upload_sha256 is not null;

update public.exhibits x
set content_type = types.mime
from public.cases c, (values (1, 'image/png'), (2, 'image/png'), (3, 'image/jpeg'),
  (4, 'application/pdf'), (5, 'application/pdf'), (6, 'application/pdf')) as types(number, mime)
where x.case_id = c.id and c.user_id is null and x.s3_key is null and x.number = types.number;

-- Runs after allocate_exhibit_number. Existing guest RPCs can keep inserting the original seed.
create function shadowbox_private.set_sample_exhibit_mime() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.s3_key is null and exists (select 1 from public.cases c where c.id = new.case_id and c.user_id is null) then
    new.content_type := case when new.number in (1, 2) then 'image/png' when new.number = 3 then 'image/jpeg'
      when new.number between 4 and 6 then 'application/pdf' end;
  end if;
  return new;
end
$$;

revoke execute on function shadowbox_private.set_sample_exhibit_mime() from public, anon, authenticated, service_role;
create trigger set_sample_exhibit_mime before insert on public.exhibits
  for each row execute function shadowbox_private.set_sample_exhibit_mime();

-- The old Lambda uses named columns. Keep owner reads but remove the raw key from
-- the authenticated Data API. New writes still use the existing owner + D77 policies.
revoke select on public.exhibits from authenticated;
grant select (id, case_id, number, title, doc_date, masked_text, status, content_type, fail_reason,
    upload_bytes, upload_sha256, read_summary, read_claim, read_claim_until),
  insert (id, content_type, upload_bytes, upload_sha256),
  update (fail_reason, read_summary, read_claim, read_claim_until)
  on public.exhibits to authenticated;

create schema shadowbox_evidence;
revoke all on schema shadowbox_evidence from public, anon, authenticated, service_role;
grant usage on schema shadowbox_evidence to authenticated;

-- The shared case lock also serializes against case edits and timeline replacement.
create function shadowbox_evidence.lock_case(p_case_id uuid) returns text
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
    and c.delete_after > statement_timestamp()
  for no key update;
  if not found or deadline <= clock_timestamp() then return null; end if;
  return owner_id;
end
$$;

create function public.reserve_evidence_upload(p_case_id uuid, p_content_type text, p_bytes integer, p_sha256 text, p_proof text)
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
  select c.delete_after into deadline from public.cases c where c.id = p_case_id;
  return jsonb_build_object('status', 'reserved', 'exhibitId', exhibit_id, 'exhibitNumber', exhibit_number,
    'deleteAfter', deadline);
end
$$;

create function shadowbox_evidence.saved_read(p_exhibit_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'status', x.status, 'caseId', x.case_id, 'deleteAfter', c.delete_after,
    'read', jsonb_build_object(
      'exhibit', jsonb_strip_nulls(jsonb_build_object('id', x.id, 'number', x.number, 'title', x.title,
        'date', x.doc_date, 'status', x.status, 'contentType', x.content_type, 'failReason', x.fail_reason)),
      'summary', coalesce(x.read_summary, ''),
      'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'date', e.event_date, 'what', e.what,
        'source', e.source, 'approved', e.approved, 'exhibitNumber', x.number) order by e.event_date, e.id)
        from public.events e where e.case_id = x.case_id and e.exhibit_id = x.id), '[]'::jsonb)
    )
  )
  from public.exhibits x join public.cases c on c.id = x.case_id where x.id = p_exhibit_id;
$$;

create function public.claim_evidence_read(p_exhibit_id uuid, p_claim_id uuid, p_proof text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  parent_id uuid;
  x record;
  case_type text;
begin
  perform private.authorize_write(p_proof);
  select e.case_id into parent_id from public.exhibits e where e.id = p_exhibit_id and e.upload_sha256 is not null;
  if not found or shadowbox_evidence.lock_case(parent_id) is null then return null; end if;

  select e.number, e.status, e.content_type, e.upload_bytes, e.upload_sha256, e.read_claim_until into x
    from public.exhibits e where e.id = p_exhibit_id and e.case_id = parent_id;
  if not found then return null; end if;
  if x.status = 'read' then return shadowbox_evidence.saved_read(p_exhibit_id); end if;
  if x.read_claim_until > clock_timestamp() then return jsonb_build_object('status', 'pending'); end if;

  select c.type into case_type from public.cases c where c.id = parent_id;
  update public.exhibits set read_claim = p_claim_id, read_claim_until = clock_timestamp() + interval '60 seconds'
    where id = p_exhibit_id;
  return jsonb_build_object('status', 'ready', 'caseId', parent_id, 'caseType', case_type, 'number', x.number,
    'contentType', x.content_type, 'sizeBytes', x.upload_bytes, 'sha256', x.upload_sha256);
end
$$;

create function public.finish_evidence_read(p_exhibit_id uuid, p_claim_id uuid, p_proof text, p_result jsonb, p_failure text)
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
    -- timeline within the 200 rows that the approval route can save.
    insert into public.events (case_id, event_date, what, exhibit_id, source, approved)
    select distinct parent_id, e.date, e.what, p_exhibit_id, 'ai', false
    from jsonb_to_recordset(p_result->'events') as e(date date, what text)
    where not exists (select 1 from public.events existing where existing.case_id = parent_id
      and existing.exhibit_id = p_exhibit_id and existing.event_date = e.date and existing.what = e.what)
    order by e.date, e.what
    limit greatest(0, 200 - (select count(*) from public.events where case_id = parent_id));
  end if;
  return shadowbox_evidence.saved_read(p_exhibit_id);
end
$$;

revoke execute on function shadowbox_evidence.lock_case(uuid), shadowbox_evidence.saved_read(uuid),
  public.reserve_evidence_upload(uuid, text, integer, text, text), public.claim_evidence_read(uuid, uuid, text),
  public.finish_evidence_read(uuid, uuid, text, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function shadowbox_evidence.lock_case(uuid), shadowbox_evidence.saved_read(uuid),
  public.reserve_evidence_upload(uuid, text, integer, text, text), public.claim_evidence_read(uuid, uuid, text),
  public.finish_evidence_read(uuid, uuid, text, jsonb, text) to authenticated;

-- Keep the previous signature and add optional exhibit fields to its response.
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
    'canExtendDelete', c.user_id is not null and not c.retention_extended
      and coalesce(c.hearing_date > (c.delete_after at time zone 'America/Toronto')::date, false),
    'exhibits', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'title', x.title,
        'date', x.doc_date, 'status', x.status,
        'contentType', x.content_type, 'failReason', x.fail_reason) order by x.number)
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
