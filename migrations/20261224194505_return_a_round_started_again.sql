-- Starting a round is safe to repeat (SB-180). A start can take longer than the browser waits. Its round was saved all
-- the same, so trying again opened and counted a second one, and an empty round stayed in the list.
-- Only the look-up before the two counts is new.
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

  -- This start, sent again: the round it opened, unless that's over, two minutes old or has an answer in it. The
  -- case is locked, so a start that came at the same moment is saved by now. The round was counted when it opened.
  select r.id into new_round_id from public.rounds r
    where r.case_id = start_hearing_round.case_id and r.mode = start_hearing_round.mode
      and r.phase = step->>'phase' and r.closed_at is null
      and r.started_at > clock_timestamp() - interval '2 minutes'
      and step->'replies' = (
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('seq', t.seq, 'speaker', t.speaker,
          'questionId', coalesce(t.question_id, t.bank_item_id), 'text', t.text)) order by t.seq)
        from public.turns t where t.round_id = r.id);
  if found then
    return jsonb_build_object('status', 'saved', 'response', step || jsonb_build_object('roundId', new_round_id));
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
