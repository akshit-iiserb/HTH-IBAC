-- =============================================================================
-- HTH 2027 - demo teams seed (T03, OPTIONAL, staging/dev only)
-- =============================================================================
-- Adds partial progress for two demo teams. It does NOT create auth users:
-- register the teams first (through the app, join code HTH2027) with these
-- credentials, then run this file:
--
--   username: demo-andromeda   password: demo-password-1
--   username: demo-cassiopeia  password: demo-password-2
--
-- The script is a no-op when either team is missing, so it is safe to run
-- against a fresh database. Never run it in production.
-- =============================================================================

do $$
declare
  v_team_a uuid;
  v_team_b uuid;

  v_s1 uuid := 'aa000000-0000-4000-8000-000000000001';
  v_s2 uuid := 'aa000000-0000-4000-8000-000000000002';

  v_s1q1 uuid := 'b1000000-0000-4000-8000-000000000001';
  v_s1q2 uuid := 'b1000000-0000-4000-8000-000000000002';
  v_s1q3 uuid := 'b1000000-0000-4000-8000-000000000003';

  v_s2h1 uuid := 'b2000000-0000-4000-8000-000000000001';
  v_s2h2 uuid := 'b2000000-0000-4000-8000-000000000002';
begin
  select id into v_team_a from public.teams where username = 'demo-andromeda';
  select id into v_team_b from public.teams where username = 'demo-cassiopeia';

  if v_team_a is null or v_team_b is null then
    raise notice 'seed-demo: register demo-andromeda and demo-cassiopeia first; nothing inserted';
    return;
  end if;

  -- Team A: section 1 complete, section 2 unlocked, one hop solved.
  insert into public.section_unlocks (team_id, section_id) values
    (v_team_a, v_s1),
    (v_team_a, v_s2)
  on conflict do nothing;

  insert into public.progress
    (team_id, question_id, status, attempts_used, pointing_status, points_awarded, solved_at)
  values
    (v_team_a, v_s1q1, 'solved', 2, 'none', 100, now() - interval '3 hours'),
    (v_team_a, v_s1q2, 'solved', 1, 'approved', 125, now() - interval '2 hours'),
    (v_team_a, v_s1q3, 'solved', 2, 'none', 100, now() - interval '90 minutes'),
    (v_team_a, v_s2h1, 'solved', 1, 'none', 50, now() - interval '30 minutes'),
    (v_team_a, v_s2h2, 'available', 1, 'none', 0, null)
  on conflict (team_id, question_id) do nothing;

  -- Team B: section 1 in progress, one answer waiting for admin review.
  insert into public.section_unlocks (team_id, section_id) values
    (v_team_b, v_s1)
  on conflict do nothing;

  insert into public.progress
    (team_id, question_id, status, attempts_used, pointing_status, points_awarded, solved_at)
  values
    (v_team_b, v_s1q1, 'solved', 1, 'none', 100, now() - interval '45 minutes'),
    (v_team_b, v_s1q2, 'available', 1, 'none', 0, null),
    (v_team_b, v_s1q3, 'available', 0, 'none', 0, null)
  on conflict (team_id, question_id) do nothing;

  insert into public.submissions
    (team_id, question_id, kind, answer_text, normalized_answer, status, check_source)
  values
    (v_team_b, v_s1q2, 'answer', 'the observatory', 'the observatory', 'pending', 'admin')
  on conflict do nothing;
end;
$$;
