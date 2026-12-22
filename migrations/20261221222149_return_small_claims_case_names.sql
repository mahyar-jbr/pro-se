-- SB-106: a Small Claims case's details hold the plaintiff's and the defendant's names, as on the claim.
-- Writes already store the whole details object. Only these two functions build the details a caller
-- reads: the summary behind the case list, create and edit, and the snapshot behind the case, the
-- hearing and the pack. Each is its current definition with the two names added. A name that isn't
-- saved is left out, so a T6 case reads as it did. Signatures and grants stay the same, so the
-- previous API keeps working after this migration.
create or replace function private.case_management_summary(p_case public.cases) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_case.id, 'type', p_case.type, 'title', p_case.title, 'hearingDate', p_case.hearing_date,
    'details', jsonb_build_object(
      'fileNumber', p_case.details->>'fileNumber', 'unitAddress', p_case.details->>'unitAddress',
      'tenantName', p_case.details->>'tenantName', 'landlordName', p_case.details->>'landlordName',
      'plaintiffName', p_case.details->>'plaintiffName', 'defendantName', p_case.details->>'defendantName'
    ),
    'notes', p_case.notes, 'deleteAfter', p_case.delete_after,
    'canExtendDelete', not p_case.retention_extended
      and coalesce(p_case.hearing_date > (p_case.delete_after at time zone 'America/Toronto')::date, false)
  ));
$$;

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
