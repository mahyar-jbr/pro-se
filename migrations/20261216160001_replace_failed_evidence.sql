-- Keep the exhibit ID, number and timeline relationships. The original s3_key is
-- immutable; replacement bytes use a server-generated object ID in the same case.
alter table public.exhibits
  add column replacement_object_id uuid,
  add column replacement_request_id uuid,
  add column replacement_until timestamptz,
  add constraint evidence_replacement_pair check (
    (replacement_object_id is null) = (replacement_request_id is null)
    and (replacement_until is null or replacement_object_id is not null)
  );
grant select (replacement_object_id, replacement_request_id, replacement_until),
  update (replacement_object_id, replacement_request_id, replacement_until, content_type, upload_bytes, upload_sha256)
  on public.exhibits to authenticated;

create table shadowbox_evidence.replacements (
  case_id uuid not null references public.cases(id) on delete cascade,
  request_id uuid not null,
  retired_key text not null unique,
  retired_sha256 text not null,
  retry_after timestamptz,
  primary key (case_id, request_id)
);
alter table shadowbox_evidence.replacements enable row level security;
revoke all on shadowbox_evidence.replacements from public, anon, authenticated, service_role;
-- A D77 transaction can recognize an older request or upload digest without reading its retired key.
grant select (case_id, request_id, retired_sha256) on shadowbox_evidence.replacements to authenticated;
create policy replacements_owner_authorized on shadowbox_evidence.replacements for select to authenticated
  using ((select current_setting('shadowbox.via_api', true)) = 'on'
    and exists (select 1 from public.cases c where c.id = case_id and c.user_id = (select auth.uid())));
create index evidence_replacements_due on shadowbox_evidence.replacements (retry_after) where retry_after is not null;
create index evidence_replacements_old_upload on shadowbox_evidence.replacements (case_id, retired_sha256);

create function shadowbox_evidence.file_suffix(p_type text) returns text
language sql immutable set search_path = '' as $$
  select case p_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'image/webp' then 'webp' when 'application/pdf' then 'pdf' end
$$;

create function shadowbox_evidence.record_replacement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  retired text;
begin
  if new.replacement_object_id is distinct from old.replacement_object_id then
    if old.status <> 'failed' or old.fail_reason not in ('too_many_pages', 'unreadable')
      or old.fail_reason is null or old.upload_sha256 is null or new.replacement_object_id is null then
      raise check_violation using message = 'Evidence is not eligible for replacement.';
    end if;

    retired := case when old.replacement_object_id is null then old.s3_key
      else left(old.s3_key, length(old.s3_key) - length(split_part(old.s3_key, '/', 5))) ||
        old.replacement_object_id::text || '.' || shadowbox_evidence.file_suffix(old.content_type)
      end;
    insert into shadowbox_evidence.replacements(case_id, request_id, retired_key, retired_sha256, retry_after)
      values (old.case_id, new.replacement_request_id, retired, old.upload_sha256, clock_timestamp() + interval '6 minutes');
  end if;
  if old.read_claim is not null and new.read_claim is null then
    new.replacement_until := null;
  end if;
  return new;
end
$$;

revoke all on function shadowbox_evidence.file_suffix(text), shadowbox_evidence.record_replacement()
  from public, anon, authenticated, service_role;
grant execute on function shadowbox_evidence.file_suffix(text) to authenticated;
create trigger record_evidence_replacement before update of replacement_object_id, read_claim on public.exhibits
  for each row execute function shadowbox_evidence.record_replacement();

create function public.reserve_evidence_replacement(p_case_id uuid, p_exhibit_id uuid, p_request_id uuid,
  p_content_type text, p_bytes integer, p_sha256 text, p_proof text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  target record;
  deadline timestamptz;
begin
  perform private.authorize_write(p_proof);
  if shadowbox_evidence.lock_case(p_case_id) is null then return null; end if;
  select e.id, e.number, e.status, e.fail_reason, e.content_type, e.upload_bytes, e.upload_sha256,
    e.read_claim_until, e.replacement_object_id, e.replacement_request_id, e.replacement_until
    into target from public.exhibits e where e.id = p_exhibit_id and e.case_id = p_case_id;
  if not found or target.upload_sha256 is null then return null; end if;

  if p_request_id is null or shadowbox_evidence.file_suffix(p_content_type) is null
    or p_bytes is null or p_bytes not between 1 and 10485760
    or p_sha256 is null or p_sha256 !~ '^[A-Za-z0-9+/]{43}=$' then
    raise invalid_parameter_value using message = 'Invalid evidence replacement.';
  end if;

  if target.replacement_request_id = p_request_id then
    if target.content_type <> p_content_type or target.upload_bytes <> p_bytes or target.upload_sha256 <> p_sha256 then
      return jsonb_build_object('status', 'mismatch');
    end if;
    -- Renew a form only while the replacement still awaits its first read.
    if target.replacement_until is not null then
      update public.exhibits set replacement_until = clock_timestamp() + interval '6 minutes' where id = target.id;
    end if;
  else
    if exists (select 1 from shadowbox_evidence.replacements r where r.case_id = p_case_id and r.request_id = p_request_id)
      or target.replacement_until > clock_timestamp() or target.read_claim_until > clock_timestamp()
      or target.status <> 'failed' or target.fail_reason not in ('too_many_pages', 'unreadable')
      or target.fail_reason is null then return jsonb_build_object('status', 'conflict'); end if;
    if target.upload_sha256 = p_sha256 or exists (select 1 from public.exhibits e
      where e.case_id = p_case_id and e.upload_sha256 = p_sha256) then return jsonb_build_object('status', 'mismatch'); end if;

    target.replacement_object_id := gen_random_uuid();
    update public.exhibits set replacement_object_id = target.replacement_object_id, replacement_request_id = p_request_id,
      replacement_until = clock_timestamp() + interval '6 minutes', content_type = p_content_type,
      upload_bytes = p_bytes, upload_sha256 = p_sha256, title = 'Untitled', doc_date = null,
      masked_text = null, read_summary = null
      where id = target.id;
  end if;

  update public.cases set last_upload_reserved_at = clock_timestamp()
    where id = p_case_id returning delete_after into deadline;
  return jsonb_build_object('status', 'reserved', 'exhibitId', target.id, 'exhibitNumber', target.number,
    'objectId', target.replacement_object_id, 'deleteAfter', deadline);
end
$$;

-- Only a trusted, owner-authorized call may ask for the current private object IDs.
create function public.evidence_download_objects(p_case_id uuid, p_proof text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
begin
  perform private.authorize_write(p_proof);
  if shadowbox_evidence.lock_case(p_case_id) is null then return null; end if;
  return (select coalesce(jsonb_object_agg(e.id, e.replacement_object_id), '{}'::jsonb)
    from public.exhibits e where e.case_id = p_case_id and e.status = 'read'
      and e.content_type is not null and e.replacement_object_id is not null);
end
$$;

revoke all on function public.reserve_evidence_replacement(uuid, uuid, uuid, text, integer, text, text),
  public.evidence_download_objects(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.reserve_evidence_replacement(uuid, uuid, uuid, text, integer, text, text),
  public.evidence_download_objects(uuid, text) to authenticated;

-- The late-object consumer still checks the case lock, then checks the exact retired
-- key. Receipts remain until the case is removed, so a late upload cannot revive it.
create function public.case_accepts_storage_object(p_case_id uuid, p_user_id text, p_key text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  parent public.cases;
begin
  if p_key is null or not starts_with(p_key, 'cases/' || p_user_id || '/' || p_case_id::text || '/') then return null; end if;
  select c.* into parent from public.cases c where c.id = p_case_id and c.user_id = p_user_id for no key update;
  return found and parent.deletion_requested_at is null and parent.delete_after > clock_timestamp()
    and not exists (select 1 from shadowbox_evidence.replacements r where r.case_id = p_case_id and r.retired_key = p_key);
end
$$;

-- Bounded nightly fallback covers superseded files whose original event was already
-- processed. Retry leases allow a failed object to be picked up again without a hot loop.
create function public.take_retired_evidence_objects()
returns jsonb language sql volatile security definer set search_path = '' as $$
  with due as (
    select r.case_id, r.request_id from shadowbox_evidence.replacements r
    where r.retry_after <= statement_timestamp() order by r.retry_after, r.case_id, r.request_id
    limit 5 for update skip locked
  ), claimed as (
    update shadowbox_evidence.replacements r set retry_after = clock_timestamp() + interval '5 minutes'
      from due where (r.case_id, r.request_id) = (due.case_id, due.request_id) returning r.retired_key
  )
  select coalesce(jsonb_agg(retired_key), '[]'::jsonb) from claimed
$$;

create function public.finish_retired_evidence_object(p_key text)
returns void language sql volatile security definer set search_path = '' as $$
  update shadowbox_evidence.replacements set retry_after = null where retired_key = p_key
$$;

revoke all on function public.case_accepts_storage_object(uuid, text, text), public.take_retired_evidence_objects(),
  public.finish_retired_evidence_object(text) from public, anon, authenticated, service_role;
grant execute on function public.case_accepts_storage_object(uuid, text, text), public.take_retired_evidence_objects(),
  public.finish_retired_evidence_object(text) to service_role;

-- A legacy reservation can never reissue a form for a superseded key.
create or replace function public.reserve_evidence_upload(p_case_id uuid, p_content_type text, p_bytes integer, p_sha256 text, p_proof text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id text;
  exhibit_id uuid;
  exhibit_number integer;
  deadline timestamptz;
  existing_type text;
  existing_bytes integer;
  existing_object uuid;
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

  select x.id, x.number, x.content_type, x.upload_bytes, x.replacement_object_id
    into exhibit_id, exhibit_number, existing_type, existing_bytes, existing_object
  from public.exhibits x where x.case_id = p_case_id and x.upload_sha256 = p_sha256;
  if found then
    if existing_object is not null or existing_type <> p_content_type or existing_bytes <> p_bytes then
      return jsonb_build_object('status', 'mismatch');
    end if;
  else
    if exists (select 1 from shadowbox_evidence.replacements r
      where r.case_id = p_case_id and r.retired_sha256 = p_sha256) then
      return jsonb_build_object('status', 'mismatch');
    end if;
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

-- Both entry points share the same case lock and read lease.
create function shadowbox_evidence.claim_current_read(p_exhibit_id uuid, p_claim_id uuid, p_proof text,
  p_replacement_request_id uuid, p_allow_replacement boolean)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  parent_id uuid;
  x record;
  case_type text;
begin
  perform private.authorize_write(p_proof);
  select e.case_id into parent_id from public.exhibits e where e.id = p_exhibit_id and e.upload_sha256 is not null;
  if not found or shadowbox_evidence.lock_case(parent_id) is null then return null; end if;

  select e.number, e.status, e.fail_reason, e.content_type, e.upload_bytes, e.upload_sha256, e.read_claim_until,
    e.replacement_object_id, e.replacement_request_id, e.replacement_until into x
    from public.exhibits e where e.id = p_exhibit_id and e.case_id = parent_id;
  if not found then return null; end if;
  if (x.replacement_object_id is not null and not p_allow_replacement)
    or (p_replacement_request_id is not null and x.replacement_request_id is distinct from p_replacement_request_id)
    then return jsonb_build_object('status', 'pending'); end if;
  if x.status = 'read' or (p_allow_replacement and x.status = 'failed'
    and x.fail_reason in ('too_many_pages', 'unreadable') and x.replacement_until is null) then
    return shadowbox_evidence.saved_read(p_exhibit_id) || jsonb_strip_nulls(jsonb_build_object('objectId', x.replacement_object_id));
  end if;
  if x.read_claim_until > clock_timestamp() then return jsonb_build_object('status', 'pending'); end if;

  select c.type into case_type from public.cases c where c.id = parent_id;
  update public.exhibits set read_claim = p_claim_id, read_claim_until = clock_timestamp() + interval '60 seconds'
    where id = p_exhibit_id;
  return jsonb_strip_nulls(jsonb_build_object('status', 'ready', 'caseId', parent_id, 'caseType', case_type, 'number', x.number,
    'objectId', x.replacement_object_id, 'contentType', x.content_type, 'sizeBytes', x.upload_bytes, 'sha256', x.upload_sha256));
end
$$;

create or replace function public.claim_evidence_read(p_exhibit_id uuid, p_claim_id uuid, p_proof text)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select shadowbox_evidence.claim_current_read(p_exhibit_id, p_claim_id, p_proof, null, false)
$$;

create function public.claim_current_evidence_read(p_exhibit_id uuid, p_claim_id uuid, p_proof text,
  p_replacement_request_id uuid)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select shadowbox_evidence.claim_current_read(p_exhibit_id, p_claim_id, p_proof, p_replacement_request_id, true)
$$;

-- Reject a read from a superseded object even if a newer generation is already read.
create function public.finish_current_evidence_read(p_exhibit_id uuid, p_claim_id uuid, p_proof text,
  p_result jsonb, p_failure text, p_object_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  parent_id uuid;
begin
  perform private.authorize_write(p_proof);
  select e.case_id into parent_id from public.exhibits e where e.id = p_exhibit_id and e.upload_sha256 is not null;
  if not found or shadowbox_evidence.lock_case(parent_id) is null then return null; end if;
  if not exists (select 1 from public.exhibits e where e.id = p_exhibit_id
    and e.replacement_object_id is not distinct from p_object_id) then
    return jsonb_build_object('status', 'pending');
  end if;
  return public.finish_evidence_read(p_exhibit_id, p_claim_id, p_proof, p_result, p_failure);
end
$$;

revoke all on function shadowbox_evidence.claim_current_read(uuid, uuid, text, uuid, boolean),
  public.claim_current_evidence_read(uuid, uuid, text, uuid),
  public.finish_current_evidence_read(uuid, uuid, text, jsonb, text, uuid) from public, anon, authenticated, service_role;
grant execute on function shadowbox_evidence.claim_current_read(uuid, uuid, text, uuid, boolean),
  public.claim_current_evidence_read(uuid, uuid, text, uuid),
  public.finish_current_evidence_read(uuid, uuid, text, jsonb, text, uuid) to authenticated;

-- Keep the live scoring RPC signature and lease while supplying readable exhibits only.
create or replace function public.claim_round_score(round_id uuid, claim_id uuid,
  token_digest bytea default null, p_proof text default null)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  claim jsonb;
begin
  if not shadowbox_scoring.authorize(token_digest, p_proof) then return null; end if;
  claim := shadowbox_scoring.reserve(round_id, claim_id, token_digest, p_proof);
  if claim->>'status' is distinct from 'ready' then return claim; end if;

  -- reserve holds the same lock as save_hearing_turn. Once closed, the transcript
  -- is stable and future turns can only replay an already saved clientTurnId.
  update public.rounds r set closed_at = clock_timestamp() where r.id = round_id and r.closed_at is null;
  return claim || jsonb_build_object('input', (
    select jsonb_build_object('caseType', c.type, 'transcript', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('seq', t.seq, 'speaker', t.speaker,
        'questionId', coalesce(t.question_id, t.bank_item_id), 'text', t.text, 'spokenMs', t.spoken_ms)) order by t.seq)
      from public.turns t where t.round_id = claim_round_score.round_id
    ), '[]'::jsonb), 'exhibits', coalesce((
      select jsonb_agg(jsonb_build_object('number', x.number, 'title', x.title) order by x.number)
      from public.exhibits x where x.case_id = c.id and x.status = 'read'
    ), '[]'::jsonb))
    from public.rounds r join public.cases c on c.id = r.case_id where r.id = round_id
  ));
end
$$;
