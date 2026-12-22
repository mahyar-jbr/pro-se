-- Personal packs share the case folder. Guest packs need a cleanup receipt that
-- survives either path that deletes an expired guest (nightly or the next signup).
create table private.guest_pack_cleanup (
  case_id uuid primary key,
  delete_after timestamptz not null,
  next_attempt_at timestamptz not null
);
create index guest_pack_cleanup_due on private.guest_pack_cleanup (next_attempt_at, case_id);
alter table private.guest_pack_cleanup enable row level security;
revoke all on table private.guest_pack_cleanup from public, anon, authenticated, service_role;

create function public.owned_pack_deadline(p_case_id uuid, p_proof text)
returns timestamptz language plpgsql volatile security invoker set search_path = '' as $$
declare
  deadline timestamptz;
begin
  perform private.authorize_write(p_proof);
  if shadowbox_evidence.lock_case(p_case_id) is null then return null; end if;
  select c.delete_after into deadline from public.cases c where c.id = p_case_id;
  return deadline;
end
$$;

create function public.reserve_guest_pack(p_case_id uuid, p_token_digest bytea)
returns timestamptz language plpgsql volatile security definer set search_path = '' as $$
declare
  deadline timestamptz;
begin
  select c.delete_after into deadline from public.cases c
  where c.id = p_case_id and c.user_id is null and c.guest_token_hash = p_token_digest
    and c.deletion_requested_at is null
  for no key update;
  if not found or deadline <= clock_timestamp() then return null; end if;

  -- Allow an in-flight PUT to settle before the sweep. Object-created events
  -- independently remove writes arriving after expiry, including after a sweep.
  insert into private.guest_pack_cleanup (case_id, delete_after, next_attempt_at)
  values (p_case_id, deadline, deadline + interval '1 minute')
  on conflict (case_id) do nothing;
  return deadline;
end
$$;

create function public.guest_pack_storage_active(p_case_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from private.guest_pack_cleanup p join public.cases c on c.id = p.case_id
    where p.case_id = p_case_id and c.user_id is null and c.deletion_requested_at is null
      and p.delete_after > clock_timestamp() and c.delete_after > clock_timestamp()
  )
$$;

create function public.take_due_guest_pack_deletions()
returns jsonb language sql volatile security definer set search_path = '' as $$
  with due as (
    select p.case_id from private.guest_pack_cleanup p
    where p.next_attempt_at <= statement_timestamp()
    order by p.next_attempt_at, p.case_id limit 5
    for update skip locked
  ), claimed as (
    update private.guest_pack_cleanup p set next_attempt_at = statement_timestamp() + interval '90 seconds'
    from due where p.case_id = due.case_id returning p.case_id
  )
  select coalesce(jsonb_agg(claimed.case_id), '[]'::jsonb) from claimed
$$;

create function public.finish_guest_pack_deletion(p_case_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  with removed as (
    delete from private.guest_pack_cleanup p
    where p.case_id = p_case_id and p.delete_after <= statement_timestamp()
    returning p.case_id
  )
  select exists (select 1 from removed)
$$;

revoke all on function public.owned_pack_deadline(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.owned_pack_deadline(uuid, text) to authenticated;
revoke all on function public.reserve_guest_pack(uuid, bytea), public.guest_pack_storage_active(uuid),
  public.take_due_guest_pack_deletions(), public.finish_guest_pack_deletion(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_guest_pack(uuid, bytea), public.guest_pack_storage_active(uuid),
  public.take_due_guest_pack_deletions(), public.finish_guest_pack_deletion(uuid) to service_role;
