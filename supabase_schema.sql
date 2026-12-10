-- =============================================================================
-- HTH 2027 - Supabase database schema (T03)
-- =============================================================================
-- Source of truth for the data model. Apply to a fresh Supabase database
-- before supabase/seed.sql:
--
--   psql "$SUPABASE_DB_URL" -f supabase_schema.sql
--   psql "$SUPABASE_DB_URL" -f supabase/seed.sql
--
-- or paste both into the Supabase SQL editor, schema first. (Once this file is
-- packaged as a migration, `supabase db reset` also runs supabase/seed.sql.)
--
-- Scope of this file: extensions, tables, constraints, indexes, views,
-- is_admin(), registration RPCs (T04), game read model RPCs (T06), answer
-- engine RPCs (T08), admin RPCs and audit (T13), content validation, storage
-- bucket/policies and content audit triggers (T18), RLS policies, grants and
-- the realtime publication (T11). Edge Functions live in supabase/functions/.
--
-- Verification queries (RLS, views, seed, bcrypt join code, T06 read model,
-- T18 content/storage backend) live in supabase/README.md.
--
-- Security posture:
--   * RLS is enabled on every table and there is no policy for anon.
--   * anon has no table privileges at all (defence in depth on top of RLS).
--   * Views are created WITH (security_invoker = true) so they run under the
--     caller's RLS instead of the view owner's privileges, and every admin
--     view also filters on is_admin().
-- =============================================================================


-- -----------------------------------------------------------------------------
-- Extensions
-- -----------------------------------------------------------------------------
-- Supabase usually ships these in the `extensions` schema already; IF NOT
-- EXISTS makes that a no-op. In a plain Postgres they install into public.
create extension if not exists pgcrypto;
create extension if not exists citext;


-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

-- True only for the hidden admin auth user. Reads the Supabase JWT
-- app_metadata claim; teams never carry it.
create or replace function public.is_admin()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'is_admin', 'false') = 'true';
$$;

comment on function public.is_admin() is
  'True when the JWT app_metadata.is_admin claim is true. Used by RLS policies and admin views.';

-- Keep updated_at honest on every table that has the column.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

-- Teams share the Supabase auth user id. Created by provision_team (T04).
create table public.teams (
  id uuid primary key references auth.users (id) on delete cascade,
  username citext not null unique,
  display_name text not null,
  is_active boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.sections (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  intro_md text,
  sort_order integer not null default 0,
  progression text not null default 'sequential'
    check (progression in ('open', 'sequential')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index sections_active_order_idx on public.sections (is_active, sort_order);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.sections (id) on delete restrict,
  -- S3 sub-questions only; NULL = main question.
  parent_id uuid,
  sort_order integer not null default 0,
  title text not null,
  prompt_md text not null default '',
  points integer not null default 0 check (points >= 0),
  -- NULL = unlimited attempts (S3).
  max_attempts integer check (max_attempts is null or max_attempts > 0),
  check_mode text check (check_mode in ('admin', 'auto')),
  -- false = Continue hop (S2).
  requires_answer boolean not null default true,
  has_pointing_task boolean not null default false,
  pointing_bonus integer not null default 0 check (pointing_bonus >= 0),
  -- S1 time/place/object, S3 constellation. Never sent before solving.
  solution_meta jsonb,
  map_x numeric(5, 2) check (map_x between 0 and 100),
  map_y numeric(5, 2) check (map_y between 0 and 100),
  map_label text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint questions_not_own_parent check (parent_id is null or parent_id <> id),
  -- Needed as the target of the composite parent FK below.
  constraint questions_id_section_key unique (id, section_id),
  -- A sub-question's parent must live in the same section.
  constraint questions_parent_same_section_fk
    foreign key (parent_id, section_id)
    references public.questions (id, section_id)
    on delete restrict
);

create index questions_section_order_idx on public.questions (section_id, sort_order);
create index questions_parent_order_idx on public.questions (parent_id, sort_order);
create index questions_section_active_idx on public.questions (section_id, is_active);

-- A parent must be a main question (the composite FK only proves same section),
-- and a question that already has children cannot be turned into one.
create or replace function public.validate_question_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parent_is_main boolean;
begin
  if new.parent_id is null then
    return new;
  end if;

  select (q.parent_id is null)
    into v_parent_is_main
    from public.questions q
   where q.id = new.parent_id;

  if v_parent_is_main is null then
    raise exception 'questions: parent % does not exist', new.parent_id;
  end if;

  if not v_parent_is_main then
    raise exception 'questions: parent % is a sub-question, not a main question', new.parent_id;
  end if;

  if exists (select 1 from public.questions q where q.parent_id = new.id) then
    raise exception 'questions: question % has sub-questions and cannot become one', new.id;
  end if;

  return new;
end;
$$;

create trigger questions_validate_parent
  before insert or update of parent_id, section_id on public.questions
  for each row execute function public.validate_question_parent();

create table public.story_pages (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  sort_order integer not null default 0,
  title text,
  body_md text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index story_pages_question_order_idx on public.story_pages (question_id, sort_order);

create table public.media (
  id uuid primary key default gen_random_uuid(),
  question_id uuid references public.questions (id) on delete cascade,
  story_page_id uuid references public.story_pages (id) on delete cascade,
  url text not null,
  alt text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),

  -- Exactly one owner: a question or a story page.
  constraint media_one_owner check (num_nonnulls(question_id, story_page_id) = 1),
  -- Alt text is required (T18): NOT NULL rejects NULL, this rejects ''/'   '.
  constraint media_alt_required check (btrim(alt) <> '')
);

create index media_question_order_idx on public.media (question_id, sort_order);
create index media_story_page_order_idx on public.media (story_page_id, sort_order);

create table public.accepted_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions (id) on delete cascade,
  answer text not null,
  created_at timestamptz not null default now()
);

create index accepted_answers_question_idx on public.accepted_answers (question_id);

create table public.game_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.progress (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  status text not null default 'available'
    check (status in ('available', 'solved', 'failed')),
  attempts_used integer not null default 0 check (attempts_used >= 0),
  pointing_status text not null default 'none'
    check (pointing_status in ('none', 'requested', 'approved', 'rejected')),
  points_awarded integer not null default 0 check (points_awarded >= 0),
  solved_at timestamptz,
  updated_at timestamptz not null default now(),

  unique (team_id, question_id)
);

create index progress_team_idx on public.progress (team_id);
create index progress_question_idx on public.progress (question_id);
create index progress_team_status_idx on public.progress (team_id, status);

create table public.section_unlocks (
  team_id uuid not null references public.teams (id) on delete cascade,
  section_id uuid not null references public.sections (id) on delete restrict,
  unlocked_at timestamptz not null default now(),
  -- NULL = automatic unlock; set = admin override (auth user id).
  unlocked_by uuid references auth.users (id) on delete set null,

  primary key (team_id, section_id)
);

create index section_unlocks_section_idx on public.section_unlocks (section_id);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete restrict,
  kind text not null check (kind in ('answer', 'pointing')),
  answer_text text,
  normalized_answer text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  check_source text check (check_source in ('auto', 'admin')),
  review_note text,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

-- One pending submission per team/question/kind.
create unique index submissions_one_pending_idx
  on public.submissions (team_id, question_id, kind)
  where status = 'pending';

create index submissions_team_created_idx on public.submissions (team_id, created_at desc);
create index submissions_question_idx on public.submissions (question_id);
create index submissions_status_created_idx on public.submissions (status, created_at);

create table public.admin_actions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid references auth.users (id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  details jsonb,
  created_at timestamptz not null default now()
);

create index admin_actions_created_idx on public.admin_actions (created_at desc);
create index admin_actions_admin_created_idx on public.admin_actions (admin_id, created_at desc);


-- -----------------------------------------------------------------------------
-- updated_at triggers
-- -----------------------------------------------------------------------------
create trigger sections_set_updated_at
  before update on public.sections
  for each row execute function public.set_updated_at();

create trigger questions_set_updated_at
  before update on public.questions
  for each row execute function public.set_updated_at();

create trigger story_pages_set_updated_at
  before update on public.story_pages
  for each row execute function public.set_updated_at();

create trigger game_config_set_updated_at
  before update on public.game_config
  for each row execute function public.set_updated_at();

create trigger progress_set_updated_at
  before update on public.progress
  for each row execute function public.set_updated_at();


-- -----------------------------------------------------------------------------
-- Views (DATA_MODEL 4)
-- -----------------------------------------------------------------------------
-- All views are security_invoker so RLS applies to the caller. They are admin
-- surfaces, so each one also filters on is_admin(); a team or anon gets zero
-- rows even if a future grant slips through.

create view public.team_scores
with (security_invoker = true) as
select
  t.id as team_id,
  t.display_name,
  count(p.id) filter (where p.status = 'solved') as solved_count,
  coalesce(sum(p.points_awarded), 0) as total_points
from public.teams t
left join public.progress p on p.team_id = t.id
where public.is_admin()
group by t.id, t.display_name;

create view public.team_progress_view
with (security_invoker = true) as
select
  t.id as team_id,
  t.username,
  t.display_name,
  (
    select s.title
    from public.section_unlocks su
    join public.sections s on s.id = su.section_id
    where su.team_id = t.id and s.is_active
    order by s.sort_order desc
    limit 1
  ) as current_section,
  count(p.id) filter (where p.status = 'solved') as solved_count,
  coalesce(sum(p.attempts_used), 0) as attempts_used,
  coalesce(sum(p.points_awarded), 0) as total_points,
  t.last_seen_at
from public.teams t
left join public.progress p on p.team_id = t.id
where public.is_admin()
group by t.id, t.username, t.display_name, t.last_seen_at;

create view public.pending_submissions_view
with (security_invoker = true) as
select
  sub.id as submission_id,
  sub.team_id,
  t.display_name,
  sub.question_id,
  q.title as question_title,
  sub.kind,
  sub.answer_text,
  sub.check_source,
  sub.created_at
from public.submissions sub
join public.teams t on t.id = sub.team_id
join public.questions q on q.id = sub.question_id
where sub.status = 'pending'
  and public.is_admin();

-- Aggregate view: HAVING (not WHERE) drops the single aggregate row for
-- non-admins instead of returning a row of zeroes.
create view public.admin_overview_view
with (security_invoker = true) as
select
  (select count(*) from public.teams where is_active) as team_count,
  (select count(*) from public.progress where status = 'solved') as total_solves,
  (select count(*) from public.submissions where status = 'pending') as pending_count,
  (select count(*) from public.teams where last_seen_at > now() - interval '5 minutes') as active_teams
having public.is_admin();


-- -----------------------------------------------------------------------------
-- Registration functions (T04, DATA_MODEL 5 "Service role only")
-- -----------------------------------------------------------------------------
-- Called by the register-team Edge Function with the service-role key, never
-- by a browser. They are security definer so the body can write teams and
-- section_unlocks (which have no write policies); EXECUTE is revoked from
-- PUBLIC in the Grants section, so only service_role may call them.

-- Bcrypt-compare a submitted join code with game_config.join_code_hash.
-- Returns false (never an error) when the code is null or config is missing.
-- The plain code is never stored, returned or logged.
create or replace function public.validate_join_code(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce(
    (
      select crypt(p_code, value #>> '{}') = value #>> '{}'
      from public.game_config
      where key = 'join_code_hash'
    ),
    false
  );
$$;

comment on function public.validate_join_code(text) is
  'Service-role only: bcrypt-compare a join code against game_config.join_code_hash.';

-- Create the team row for a freshly created auth user and unlock the first
-- active section (section 1). Raises on duplicate username or missing section
-- so the Edge Function can delete the auth user and leave nothing behind.
create or replace function public.provision_team(
  p_user_id uuid,
  p_username citext,
  p_display_name text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_section_id uuid;
begin
  if p_user_id is null or p_username is null or p_display_name is null then
    raise exception 'provision_team: missing required argument';
  end if;

  -- citext compares case-insensitively but preserves the stored case, so
  -- lowercase here as well as in the Edge Function.
  insert into public.teams (id, username, display_name)
  values (p_user_id, lower(p_username::text)::citext, p_display_name);

  select s.id
    into v_section_id
    from public.sections s
   where s.is_active
   order by s.sort_order, s.id
   limit 1;

  if v_section_id is null then
    raise exception 'provision_team: no active section to unlock';
  end if;

  insert into public.section_unlocks (team_id, section_id)
  values (p_user_id, v_section_id);
end;
$$;

comment on function public.provision_team(uuid, citext, text) is
  'Service-role only: create the team row and unlock the first active section.';


-- -----------------------------------------------------------------------------
-- Game read model (T06, DATA_MODEL 5, SPEC 5 / 6.1 / 6.4-6.5)
-- -----------------------------------------------------------------------------
-- Contestant-facing read RPCs. All of them derive the team from auth.uid() -
-- none takes a team id - and are security definer so they can read content
-- tables (which have no team RLS policy) and write progress rows. EXECUTE is
-- granted to authenticated only (Grants section); anon and PUBLIC get none.
--
-- Visibility model (SPEC 5 / 6.1):
--   * A section is visible only when section_unlocks has a row for the team.
--   * 'open' sections: every active main question is visible (S1 carousel).
--   * 'sequential' sections: solved questions stay readable, plus the next
--     unsolved one. Main questions are sequenced first; within a main question
--     its sub-questions are sequenced the same way (S2 hops, S3 stops).
--   * S3 main-after-children: a main question's own answer input is available
--     only once every active sub-question is solved (the payload exposes this
--     as answer_available; the main's story/prompt stays readable before that).
--   * A failed question stays visible and blocks the next item until an admin
--     resets it; solved items stay readable and advance the sequence.
--
-- Locked sections are denied with a documented JSON shape instead of raising:
--   { "error": "locked", "message": "This section is locked for your team." }
-- Unknown/inactive sections return { "error": "not_found", ... }.
--
-- Spoiler rules: accepted_answers is never read by any function here, and
-- questions.solution_meta is only included for solved questions.

-- The calling team, from the JWT. Raises for anon (no uid) and for an
-- authenticated user that is not a team (e.g. the hidden admin user).
create or replace function public.current_team_id()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if not exists (select 1 from public.teams t where t.id = v_uid) then
    raise exception 'no team for this session' using errcode = '42501';
  end if;

  return v_uid;
end;
$$;

comment on function public.current_team_id() is
  'Internal: auth.uid() validated as an existing team. Raises otherwise.';

-- Whether the team has the section unlocked (registration unlock or admin
-- override). The only gate between a team and a section's content.
create or replace function public.section_is_unlocked(p_team_id uuid, p_section_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.section_unlocks su
    where su.team_id = p_team_id
      and su.section_id = p_section_id
  );
$$;

comment on function public.section_is_unlocked(uuid, uuid) is
  'Internal: true when section_unlocks has a row for (team, section).';

-- The single visibility rule used by every read. See the header comment.
-- Recurses one level: a sub-question asks about its main question first.
create or replace function public.is_question_visible(p_team_id uuid, p_question_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_question public.questions%rowtype;
  v_progression text;
  v_is_solved boolean;
  v_first_unsolved_id uuid;
begin
  select q.*
    into v_question
    from public.questions q
    join public.sections s on s.id = q.section_id
   where q.id = p_question_id
     and q.is_active
     and s.is_active;

  if not found then
    return false;
  end if;

  if not public.section_is_unlocked(p_team_id, v_question.section_id) then
    return false;
  end if;

  select s.progression into v_progression
    from public.sections s
   where s.id = v_question.section_id;

  v_is_solved := exists (
    select 1
    from public.progress p
    where p.team_id = p_team_id
      and p.question_id = v_question.id
      and p.status = 'solved'
  );

  -- Main question: open shows all; sequential shows solved + next unsolved.
  if v_question.parent_id is null then
    if v_progression = 'open' then
      return true;
    end if;

    select q2.id
      into v_first_unsolved_id
      from public.questions q2
     where q2.section_id = v_question.section_id
       and q2.is_active
       and q2.parent_id is null
       and not exists (
         select 1
         from public.progress p2
         where p2.team_id = p_team_id
           and p2.question_id = q2.id
           and p2.status = 'solved'
       )
     order by q2.sort_order, q2.id
     limit 1;

    return v_is_solved or v_question.id = v_first_unsolved_id;
  end if;

  -- Sub-question: the parent main must be visible, and within the parent the
  -- same "solved + next unsolved" sequence applies (S3 stops).
  if not public.is_question_visible(p_team_id, v_question.parent_id) then
    return false;
  end if;

  if v_is_solved then
    return true;
  end if;

  select q2.id
    into v_first_unsolved_id
    from public.questions q2
   where q2.parent_id = v_question.parent_id
     and q2.is_active
     and not exists (
       select 1
       from public.progress p2
       where p2.team_id = p_team_id
         and p2.question_id = q2.id
         and p2.status = 'solved'
     )
   order by q2.sort_order, q2.id
   limit 1;

  return v_question.id = v_first_unsolved_id;
end;
$$;

comment on function public.is_question_visible(uuid, uuid) is
  'Internal: SPEC 5/6.1 visibility for a team (locked section, progression, S3 child sequence).';

-- Menu state: team identity, every active section with a lock status, totals
-- and whether the map icon should appear.
create or replace function public.get_team_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team_id uuid;
  v_team public.teams%rowtype;
  v_sections jsonb;
  v_totals jsonb;
  v_map_points integer;
begin
  v_team_id := public.current_team_id();

  select * into v_team from public.teams t where t.id = v_team_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'slug', s.slug,
        'title', s.title,
        'sort_order', s.sort_order,
        'progression', s.progression,
        'status', case
          when su.team_id is null then 'locked'
          when not exists (
            select 1
            from public.questions q
            where q.section_id = s.id
              and q.is_active
              and q.parent_id is null
              and not exists (
                select 1
                from public.progress p
                where p.team_id = v_team_id
                  and p.question_id = q.id
                  and p.status = 'solved'
              )
          ) then 'completed'
          else 'unlocked'
        end,
        'unlocked_at', su.unlocked_at,
        -- Intro copy is section content: locked sections get null.
        'intro_md', case when su.team_id is not null then s.intro_md end
      )
      order by s.sort_order, s.id
    ),
    '[]'::jsonb
  )
  into v_sections
  from public.sections s
  left join public.section_unlocks su
    on su.section_id = s.id and su.team_id = v_team_id
  where s.is_active;

  select jsonb_build_object(
    'solved_count', count(*) filter (where p.status = 'solved'),
    'points', coalesce(sum(p.points_awarded), 0)
  )
  into v_totals
  from public.progress p
  where p.team_id = v_team_id;

  select count(*)::integer
    into v_map_points
    from public.progress p
    join public.questions q on q.id = p.question_id
   where p.team_id = v_team_id
     and p.status = 'solved'
     and q.parent_id is not null
     and q.map_x is not null
     and q.map_y is not null;

  return jsonb_build_object(
    'team', jsonb_build_object(
      'display_name', v_team.display_name,
      'username', v_team.username
    ),
    'sections', v_sections,
    'totals', v_totals,
    'map', jsonb_build_object(
      'available', v_map_points > 0,
      'revealed_points', v_map_points
    )
  );
end;
$$;

comment on function public.get_team_state() is
  'Contestant: team, section lock/completion status, totals, map availability.';

-- One section's visible content: questions with story/media/progress, and the
-- map payload (image, size, solved points, constellation segments).
create or replace function public.get_section_content(p_section_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team_id uuid;
  v_section public.sections%rowtype;
  v_questions jsonb;
  v_map jsonb;
begin
  v_team_id := public.current_team_id();

  select s.* into v_section
    from public.sections s
   where s.id = p_section_id
     and s.is_active;

  if not found then
    return jsonb_build_object(
      'error', 'not_found',
      'message', 'Section not found.'
    );
  end if;

  if not public.section_is_unlocked(v_team_id, p_section_id) then
    return jsonb_build_object(
      'error', 'locked',
      'message', 'This section is locked for your team.'
    );
  end if;

  -- Materialize progress rows for everything the team can see right now.
  -- ON CONFLICT DO NOTHING: an existing row (attempts, status, points) is
  -- never touched by a read.
  insert into public.progress (team_id, question_id)
  select v_team_id, q.id
  from public.questions q
  where q.section_id = p_section_id
    and public.is_question_visible(v_team_id, q.id)
  on conflict (team_id, question_id) do nothing;

  select coalesce(
    jsonb_agg(
      (
        jsonb_build_object(
          'id', q.id,
          'parent_id', q.parent_id,
          'sort_order', q.sort_order,
          'title', q.title,
          'prompt_md', q.prompt_md,
          'points', q.points,
          'max_attempts', q.max_attempts,
          'attempts_used', coalesce(p.attempts_used, 0),
          -- Progress status, with 'pending' while an answer awaits review.
          'status', case
            when p.status = 'solved' then 'solved'
            when p.status = 'failed' then 'failed'
            when exists (
              select 1
              from public.submissions sub
              where sub.team_id = v_team_id
                and sub.question_id = q.id
                and sub.kind = 'answer'
                and sub.status = 'pending'
            ) then 'pending'
            else 'available'
          end,
          'pointing_status', coalesce(p.pointing_status, 'none'),
          -- Note from the team's most recent answer submission, if any.
          'review_note', (
            select sub.review_note
            from public.submissions sub
            where sub.team_id = v_team_id
              and sub.question_id = q.id
              and sub.kind = 'answer'
            order by sub.created_at desc
            limit 1
          ),
          'requires_answer', q.requires_answer,
          'has_pointing_task', q.has_pointing_task,
          'pointing_bonus', q.pointing_bonus,
          -- S3 main-after-children: the main's own input appears only when
          -- every active child is solved. Sub-questions are always answerable
          -- when visible.
          'answer_available', case
            when q.parent_id is not null then true
            when not exists (
              select 1 from public.questions c
              where c.parent_id = q.id and c.is_active
            ) then true
            when not exists (
              select 1
              from public.questions c
              where c.parent_id = q.id
                and c.is_active
                and not exists (
                  select 1
                  from public.progress cp
                  where cp.team_id = v_team_id
                    and cp.question_id = c.id
                    and cp.status = 'solved'
                )
            ) then true
            else false
          end,
          'children_total', (
            select count(*)::integer
            from public.questions c
            where c.parent_id = q.id and c.is_active
          ),
          'children_solved', (
            select count(*)::integer
            from public.questions c
            join public.progress cp
              on cp.question_id = c.id
             and cp.team_id = v_team_id
             and cp.status = 'solved'
            where c.parent_id = q.id and c.is_active
          ),
          'story_pages', (
            select coalesce(
              jsonb_agg(
                jsonb_build_object(
                  'id', sp.id,
                  'sort_order', sp.sort_order,
                  'title', sp.title,
                  'body_md', sp.body_md,
                  'media', (
                    select coalesce(
                      jsonb_agg(
                        jsonb_build_object(
                          'id', m.id,
                          'url', m.url,
                          'alt', m.alt,
                          'sort_order', m.sort_order
                        )
                        order by m.sort_order, m.id
                      ),
                      '[]'::jsonb
                    )
                    from public.media m
                    where m.story_page_id = sp.id
                  )
                )
                order by sp.sort_order, sp.id
              ),
              '[]'::jsonb
            )
            from public.story_pages sp
            where sp.question_id = q.id
          ),
          'media', (
            select coalesce(
              jsonb_agg(
                jsonb_build_object(
                  'id', m.id,
                  'url', m.url,
                  'alt', m.alt,
                  'sort_order', m.sort_order
                )
                order by m.sort_order, m.id
              ),
              '[]'::jsonb
            )
            from public.media m
            where m.question_id = q.id
          )
        )
        -- Spoiler gate: solution metadata exists only after solving.
        || case
          when p.status = 'solved' and q.solution_meta is not null
            then jsonb_build_object('solution_meta', q.solution_meta)
          else '{}'::jsonb
        end
      )
      -- Main first, then its children in order, then the next main.
      order by coalesce(pq.sort_order, q.sort_order),
               (q.parent_id is not null),
               q.sort_order,
               q.id
    ),
    '[]'::jsonb
  )
  into v_questions
  from public.questions q
  left join public.questions pq on pq.id = q.parent_id
  left join public.progress p
    on p.team_id = v_team_id and p.question_id = q.id
  where q.section_id = p_section_id
    and public.is_question_visible(v_team_id, q.id);

  -- Map: only solved S3 sub-questions have points; each main question's
  -- solved points in child order give its constellation segments.
  with solved_points as (
    select
      q.id,
      q.parent_id as main_id,
      mq.title as main_title,
      mq.sort_order as main_sort,
      q.sort_order,
      q.map_x as x,
      q.map_y as y,
      q.map_label
    from public.questions q
    join public.questions mq on mq.id = q.parent_id
    join public.progress p
      on p.question_id = q.id
     and p.team_id = v_team_id
     and p.status = 'solved'
    where q.section_id = p_section_id
      and q.parent_id is not null
      and q.map_x is not null
      and q.map_y is not null
  ),
  segments as (
    select
      sp.main_id,
      sp.main_title,
      sp.main_sort,
      sp.sort_order,
      sp.x as x1,
      sp.y as y1,
      lead(sp.x) over (partition by sp.main_id order by sp.sort_order) as x2,
      lead(sp.y) over (partition by sp.main_id order by sp.sort_order) as y2
    from solved_points sp
  )
  select jsonb_build_object(
    'image_url', (select value #>> '{}' from public.game_config where key = 'map_image_url'),
    'width', (select (value #>> '{}')::integer from public.game_config where key = 'map_width'),
    'height', (select (value #>> '{}')::integer from public.game_config where key = 'map_height'),
    'points', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'question_id', sp.id,
            'main_question_id', sp.main_id,
            'x', sp.x,
            'y', sp.y,
            'label', sp.map_label,
            'sort_order', sp.sort_order
          )
          order by sp.main_sort, sp.sort_order
        )
        from solved_points sp
      ),
      '[]'::jsonb
    ),
    'lines', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'main_question_id', g.main_id,
            'label', g.main_title,
            'segments', g.segments
          )
          order by g.main_sort
        )
        from (
          select
            s.main_id,
            s.main_title,
            s.main_sort,
            jsonb_agg(
              jsonb_build_object(
                'x1', s.x1, 'y1', s.y1, 'x2', s.x2, 'y2', s.y2
              )
              order by s.sort_order
            ) as segments
          from segments s
          where s.x2 is not null
          group by s.main_id, s.main_title, s.main_sort
        ) g
      ),
      '[]'::jsonb
    )
  )
  into v_map;

  return jsonb_build_object(
    'section', jsonb_build_object(
      'id', v_section.id,
      'slug', v_section.slug,
      'title', v_section.title,
      'intro_md', v_section.intro_md,
      'sort_order', v_section.sort_order,
      'progression', v_section.progression
    ),
    'questions', v_questions,
    'map', v_map
  );
end;
$$;

comment on function public.get_section_content(uuid) is
  'Contestant: visible questions with story/media/progress and the map payload. Denies locked sections.';

-- Presence ping from the contestant app.
create or replace function public.heartbeat()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.teams
     set last_seen_at = now()
   where id = public.current_team_id();
end;
$$;

comment on function public.heartbeat() is
  'Contestant: set teams.last_seen_at = now() for auth.uid().';


-- -----------------------------------------------------------------------------
-- Answer engine (T08, DATA_MODEL 5-6, SPEC 6.1-6.5)
-- -----------------------------------------------------------------------------
-- Contestant write RPCs: submit_answer, complete_story_hop, request_pointing.
-- Like the read model they derive the team from auth.uid() (there is no team id
-- parameter), are security definer so they can write progress / submissions /
-- section_unlocks (which have no team write policies) and are executable by
-- authenticated only (Grants section).
--
-- Every RPC returns the same JSON shape:
--   { result: 'solved'|'pending'|'wrong'|'locked',
--     attempts_left: integer|null,   -- null = unlimited attempts
--     points_awarded: integer,
--     message: text,
--     review_note: text|null }
-- Denied calls return result 'locked' instead of raising; the only raised
-- errors are 'not authenticated' / 'no team for this session' from
-- current_team_id() (anon, or the hidden admin user).
--
-- State machine (DATA_MODEL 6.2):
--   submit: active question, unlocked section, visible question,
--           progress.status = 'available', no pending answer submission,
--           attempts_used < max_attempts (when finite), S3 main children solved
--           -> attempts_used += 1
--              admin check: insert a pending submission (input stays locked)
--              auto check:  match -> solved + points
--                           no match and attempts exhausted -> failed
--                           no match -> available
--   solve:  progress.points_awarded = questions.points; when every active main
--           question in the section is solved, the next active section is
--           inserted into section_unlocks. Pointing bonuses never gate this.

-- Answer normalization (DATA_MODEL 6.1). Must stay identical in behavior to
-- normalizeAnswer() in src/lib/game-logic.js:
--   1. Unicode NFKD, remove the U+0300-U+036F combining marks.
--   2. Lowercase.
--   3. Every non-alphanumeric character becomes a space.
--   4. Collapse whitespace and trim.
-- Exact equality with a normalized accepted answer is a match; no fuzzy logic.
create or replace function public.normalize_answer(p_answer text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(
    regexp_replace(
      replace(replace(replace(replace(replace(replace(replace(replace(
        lower(
          regexp_replace(
            normalize(coalesce(p_answer, ''), NFKD),
            '[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0711\u0730-\u074a\u07a6-\u07b0\u07eb-\u07f3\u0816-\u082b\u0859-\u085b\u08e3-\u0902\u093a\u093c\u0941-\u0948\u094d\u0951-\u0957\u0962-\u0963\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20f0\ufe20-\ufe2f]', '', 'g'
          )
        ),
        'æ', 'ae'), 'œ', 'oe'), 'ß', 'ss'), 'ø', 'o'), 'ł', 'l'), 'đ', 'd'), 'ð', 'd'), 'þ', 'th'),
      '[^a-z0-9]+', ' ', 'g'
    )
  );
$$;

comment on function public.normalize_answer(text) is
  'Internal: DATA_MODEL 6.1 normalization, identical to src/lib/game-logic.js normalizeAnswer().';

-- After a solve, unlock the next active section once every active main question
-- in p_section_id is solved. Pointing never gates completion. Returns the
-- unlocked section id (or null when the section is not complete / is the last).
create or replace function public.complete_section_if_done(
  p_team_id uuid,
  p_section_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_section public.sections%rowtype;
  v_next_id uuid;
begin
  -- A section with no active main question never auto-completes.
  if not exists (
    select 1 from public.questions q
    where q.section_id = p_section_id and q.is_active and q.parent_id is null
  ) then
    return null;
  end if;

  -- Every active main question (not sub-question) must be solved.
  if exists (
    select 1
    from public.questions q
    where q.section_id = p_section_id
      and q.is_active
      and q.parent_id is null
      and not exists (
        select 1
        from public.progress p
        where p.team_id = p_team_id
          and p.question_id = q.id
          and p.status = 'solved'
      )
  ) then
    return null;
  end if;

  select s.* into v_section from public.sections s where s.id = p_section_id;

  select s2.id
    into v_next_id
    from public.sections s2
   where s2.is_active
     and (s2.sort_order, s2.id) > (v_section.sort_order, v_section.id)
   order by s2.sort_order, s2.id
   limit 1;

  if v_next_id is not null then
    insert into public.section_unlocks (team_id, section_id)
    values (p_team_id, v_next_id)
    on conflict (team_id, section_id) do nothing;
  end if;

  return v_next_id;
end;
$$;

comment on function public.complete_section_if_done(uuid, uuid) is
  'Internal: unlock the next active section when all active main questions of p_section_id are solved.';

-- Answer submission: the full attempt state machine (see the block comment).
create or replace function public.submit_answer(
  p_question_id uuid,
  p_answer text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team_id uuid;
  v_question public.questions%rowtype;
  v_progress public.progress%rowtype;
  v_normalized text;
  v_attempts_left integer;
  v_children_left integer;
begin
  v_team_id := public.current_team_id();

  select q.*
    into v_question
    from public.questions q
    join public.sections s on s.id = q.section_id
   where q.id = p_question_id
     and q.is_active
     and s.is_active;

  if not found then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'Question not found or no longer available.', 'review_note', null);
  end if;

  if not public.section_is_unlocked(v_team_id, v_question.section_id) then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'This section is locked for your team.', 'review_note', null);
  end if;

  if not public.is_question_visible(v_team_id, p_question_id) then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'This question is not available yet.', 'review_note', null);
  end if;

  -- Materialize the progress row (reads do this too) and serialize concurrent
  -- submissions for this team/question behind its row lock.
  insert into public.progress (team_id, question_id)
  values (v_team_id, p_question_id)
  on conflict (team_id, question_id) do nothing;

  select *
    into v_progress
    from public.progress
   where team_id = v_team_id
     and question_id = p_question_id
     for update;

  v_attempts_left := case
    when v_question.max_attempts is null then null
    else greatest(v_question.max_attempts - v_progress.attempts_used, 0)
  end;

  if v_progress.status = 'solved' then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'This question is already solved.', 'review_note', null);
  end if;

  if v_progress.status = 'failed' then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', 0, 'points_awarded', 0,
      'message', 'No attempts left - this question is locked.', 'review_note', null);
  end if;

  if exists (
    select 1 from public.submissions sub
    where sub.team_id = v_team_id
      and sub.question_id = p_question_id
      and sub.kind = 'answer'
      and sub.status = 'pending'
  ) then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'Your answer is waiting for an organizer to review it.', 'review_note', null);
  end if;

  if v_question.max_attempts is not null
     and v_progress.attempts_used >= v_question.max_attempts then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', 0, 'points_awarded', 0,
      'message', 'No attempts left - this question is locked.', 'review_note', null);
  end if;

  if not v_question.requires_answer then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'This hop has no answer - use Continue.', 'review_note', null);
  end if;

  -- S3 main questions are answerable only after every active sub-question is
  -- solved (the read model exposes this as answer_available; enforce it here).
  select count(*)::integer
    into v_children_left
    from public.questions c
   where c.parent_id = p_question_id
     and c.is_active
     and not exists (
       select 1
       from public.progress cp
       where cp.team_id = v_team_id
         and cp.question_id = c.id
         and cp.status = 'solved'
     );

  if v_children_left > 0 then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'Solve all sub-questions before answering the main question.',
      'review_note', null);
  end if;

  -- A blank answer is not an attempt: it cannot be checked and would create a
  -- meaningless pending submission.
  if p_answer is null or public.normalize_answer(p_answer) = '' then
    return jsonb_build_object(
      'result', 'wrong', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'Enter an answer.', 'review_note', null);
  end if;

  update public.progress
     set attempts_used = attempts_used + 1
   where id = v_progress.id
  returning * into v_progress;

  v_attempts_left := case
    when v_question.max_attempts is null then null
    else greatest(v_question.max_attempts - v_progress.attempts_used, 0)
  end;

  v_normalized := public.normalize_answer(p_answer);

  -- Admin-checked question (S1): queue it; the input stays locked until an
  -- organizer reviews it (T13).
  if coalesce(v_question.check_mode, 'admin') <> 'auto' then
    insert into public.submissions
      (team_id, question_id, kind, answer_text, normalized_answer, status, check_source)
    values
      (v_team_id, p_question_id, 'answer', p_answer, v_normalized, 'pending', 'admin')
    on conflict (team_id, question_id, kind) where status = 'pending' do nothing;

    return jsonb_build_object(
      'result', 'pending', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'Your answer is waiting for an organizer to verify it.',
      'review_note', null);
  end if;

  -- Auto-checked question (S2/S3): exact match against normalized aliases.
  if exists (
    select 1
    from public.accepted_answers a
    where a.question_id = p_question_id
      and public.normalize_answer(a.answer) = v_normalized
  ) then
    update public.progress
       set status = 'solved',
           solved_at = now(),
           points_awarded = v_question.points
     where id = v_progress.id;

    perform public.complete_section_if_done(v_team_id, v_question.section_id);

    return jsonb_build_object(
      'result', 'solved', 'attempts_left', v_attempts_left,
      'points_awarded', v_question.points, 'message', 'Correct!',
      'review_note', null);
  end if;

  if v_question.max_attempts is not null
     and v_progress.attempts_used >= v_question.max_attempts then
    update public.progress set status = 'failed' where id = v_progress.id;

    return jsonb_build_object(
      'result', 'wrong', 'attempts_left', 0, 'points_awarded', 0,
      'message', 'Not quite - no attempts left. This question is locked.',
      'review_note', null);
  end if;

  return jsonb_build_object(
    'result', 'wrong', 'attempts_left', v_attempts_left, 'points_awarded', 0,
    'message', 'Not quite - try again.', 'review_note', null);
end;
$$;

comment on function public.submit_answer(uuid, text) is
  'Contestant: attempt state machine for an answer (auto check or admin queue). Returns result JSON.';

-- Complete a no-answer story hop (S2 Continue) and advance the chain.
create or replace function public.complete_story_hop(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team_id uuid;
  v_question public.questions%rowtype;
  v_progress public.progress%rowtype;
  v_attempts_left integer;
begin
  v_team_id := public.current_team_id();

  select q.*
    into v_question
    from public.questions q
    join public.sections s on s.id = q.section_id
   where q.id = p_question_id
     and q.is_active
     and s.is_active;

  if not found then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'Question not found or no longer available.', 'review_note', null);
  end if;

  if not public.section_is_unlocked(v_team_id, v_question.section_id) then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'This section is locked for your team.', 'review_note', null);
  end if;

  if not public.is_question_visible(v_team_id, p_question_id) then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'This question is not available yet.', 'review_note', null);
  end if;

  if v_question.requires_answer then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'This hop needs an answer - it cannot be skipped.', 'review_note', null);
  end if;

  insert into public.progress (team_id, question_id)
  values (v_team_id, p_question_id)
  on conflict (team_id, question_id) do nothing;

  select *
    into v_progress
    from public.progress
   where team_id = v_team_id
     and question_id = p_question_id
     for update;

  v_attempts_left := case
    when v_question.max_attempts is null then null
    else greatest(v_question.max_attempts - v_progress.attempts_used, 0)
  end;

  if v_progress.status = 'solved' then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'This hop is already completed.', 'review_note', null);
  end if;

  if v_progress.status = 'failed' then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', 0, 'points_awarded', 0,
      'message', 'This hop is locked.', 'review_note', null);
  end if;

  update public.progress
     set status = 'solved',
         solved_at = now(),
         points_awarded = v_question.points
   where id = v_progress.id;

  perform public.complete_section_if_done(v_team_id, v_question.section_id);

  return jsonb_build_object(
    'result', 'solved', 'attempts_left', v_attempts_left,
    'points_awarded', v_question.points, 'message', 'Hop completed.',
    'review_note', null);
end;
$$;

comment on function public.complete_story_hop(uuid) is
  'Contestant: complete a visible no-answer story hop (Continue) and advance the chain.';

-- Request an admin pointing check after solving a pointing question. The
-- pointing bonus itself is awarded on approval (T13).
create or replace function public.request_pointing(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team_id uuid;
  v_question public.questions%rowtype;
  v_progress public.progress%rowtype;
  v_attempts_left integer;
begin
  v_team_id := public.current_team_id();

  select q.*
    into v_question
    from public.questions q
    join public.sections s on s.id = q.section_id
   where q.id = p_question_id
     and q.is_active
     and s.is_active;

  if not found then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'Question not found or no longer available.', 'review_note', null);
  end if;

  if not public.section_is_unlocked(v_team_id, v_question.section_id) then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', null, 'points_awarded', 0,
      'message', 'This section is locked for your team.', 'review_note', null);
  end if;

  select *
    into v_progress
    from public.progress
   where team_id = v_team_id
     and question_id = p_question_id
     for update;

  v_attempts_left := case
    when v_question.max_attempts is null then null
    else greatest(v_question.max_attempts - coalesce(v_progress.attempts_used, 0), 0)
  end;

  if v_progress.id is null or v_progress.status <> 'solved' then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'Solve this question before requesting a pointing check.',
      'review_note', null);
  end if;

  if not v_question.has_pointing_task then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'This question has no pointing task.', 'review_note', null);
  end if;

  if v_progress.pointing_status = 'approved' then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'A pointing check has already been awarded for this question.',
      'review_note', null);
  end if;

  if v_progress.pointing_status = 'requested' or exists (
    select 1 from public.submissions sub
    where sub.team_id = v_team_id
      and sub.question_id = p_question_id
      and sub.kind = 'pointing'
      and sub.status in ('pending', 'approved')
  ) then
    return jsonb_build_object(
      'result', 'locked', 'attempts_left', v_attempts_left, 'points_awarded', 0,
      'message', 'A pointing check is already requested for this question.',
      'review_note', null);
  end if;

  insert into public.submissions (team_id, question_id, kind, status, check_source)
  values (v_team_id, p_question_id, 'pointing', 'pending', 'admin');

  update public.progress
     set pointing_status = 'requested'
   where id = v_progress.id;

  return jsonb_build_object(
    'result', 'pending', 'attempts_left', v_attempts_left, 'points_awarded', 0,
    'message', 'Pointing check requested. An organizer will review it.',
    'review_note', null);
end;
$$;

comment on function public.request_pointing(uuid) is
  'Contestant: queue a pointing submission for a solved pointing question (once).';


-- -----------------------------------------------------------------------------
-- Admin actions (T13, DATA_MODEL 5 "Admin", SPEC 7)
-- -----------------------------------------------------------------------------
-- Committee-only RPCs. They are security definer so the body can write
-- progress, submissions, section_unlocks, game_config and admin_actions (none
-- of those has a write policy for authenticated), and they take the actor from
-- auth.uid(). Teams are `authenticated` too, so require_admin() checks the
-- app_metadata.is_admin claim on every call: a team session is denied with
-- SQLSTATE 42501 and changes nothing.
--
-- Decisions follow DATA_MODEL 6.2:
--   answer approve   -> progress solved, points = questions.points, section
--                       completion (next unlock) is evaluated
--   answer reject    -> failed when attempts are exhausted, else available
--   pointing approve -> pointing_status approved, bonus added exactly once
--   pointing reject  -> pointing_status rejected
-- Each successful call appends an admin_actions row (who, what, target, when).

-- Raise unless the caller is the hidden admin user. Returns the admin id.
create or replace function public.require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin_id uuid;
begin
  v_admin_id := auth.uid();

  if v_admin_id is null or not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;

  return v_admin_id;
end;
$$;

comment on function public.require_admin() is
  'Internal: raise unless the caller carries app_metadata.is_admin; returns auth.uid().';

-- Append one audit row for the calling admin.
create or replace function public.log_admin_action(
  p_action text,
  p_target_type text,
  p_target_id text,
  p_details jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.admin_actions (admin_id, action, target_type, target_id, details)
  values (auth.uid(), p_action, p_target_type, p_target_id, p_details);
$$;

comment on function public.log_admin_action(text, text, text, jsonb) is
  'Internal: write an admin_actions audit row for the calling admin.';

-- Approve or reject a pending answer or pointing submission.
-- p_decision accepts 'approve'/'reject' (or 'approved'/'rejected').
-- Returns { result, kind, team_id, question_id, points_awarded,
--           progress_status, pointing_status, message }.
create or replace function public.admin_review_submission(
  p_submission_id uuid,
  p_decision text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid;
  v_decision text;
  v_note text;
  v_submission public.submissions%rowtype;
  v_question public.questions%rowtype;
  v_progress public.progress%rowtype;
  v_points integer := 0;
  v_message text;
begin
  v_admin_id := public.require_admin();

  v_decision := lower(btrim(coalesce(p_decision, '')));
  if v_decision = 'approve' then
    v_decision := 'approved';
  elsif v_decision = 'reject' then
    v_decision := 'rejected';
  end if;
  if v_decision not in ('approved', 'rejected') then
    raise exception 'admin_review_submission: decision must be approve or reject';
  end if;

  v_note := nullif(btrim(coalesce(p_note, '')), '');

  -- Lock the submission so two admins cannot review it twice.
  select *
    into v_submission
    from public.submissions
   where id = p_submission_id
     for update;

  if not found then
    raise exception 'admin_review_submission: submission not found';
  end if;

  if v_submission.status <> 'pending' then
    raise exception 'admin_review_submission: submission has already been reviewed';
  end if;

  select * into v_question from public.questions where id = v_submission.question_id;

  -- submit_answer creates this row, but be defensive for old data.
  insert into public.progress (team_id, question_id)
  values (v_submission.team_id, v_submission.question_id)
  on conflict (team_id, question_id) do nothing;

  select *
    into v_progress
    from public.progress
   where team_id = v_submission.team_id
     and question_id = v_submission.question_id
     for update;

  if v_submission.kind = 'answer' then
    if v_decision = 'approved' then
      if v_progress.status = 'solved' then
        v_message := 'This question was already solved.';
      else
        update public.progress
           set status = 'solved',
               solved_at = now(),
               points_awarded = v_question.points
         where id = v_progress.id
         returning * into v_progress;

        v_points := v_question.points;
        perform public.complete_section_if_done(v_submission.team_id, v_question.section_id);
        v_message := 'Answer approved.';
      end if;
    elsif v_progress.status = 'solved' then
      -- A stale rejection must never un-solve a question.
      v_message := 'This question was already solved; the rejection changed nothing.';
    elsif v_question.max_attempts is not null
          and v_progress.attempts_used >= v_question.max_attempts then
      update public.progress set status = 'failed'
       where id = v_progress.id
       returning * into v_progress;
      v_message := 'Answer rejected - no attempts left.';
    else
      update public.progress set status = 'available'
       where id = v_progress.id
       returning * into v_progress;
      v_message := 'Answer rejected - the team may try again.';
    end if;
  else
    -- Pointing submission.
    if v_decision = 'approved' then
      if v_progress.pointing_status = 'approved' then
        v_message := 'A pointing check was already awarded.';
      else
        v_points := v_question.pointing_bonus;
        update public.progress
           set pointing_status = 'approved',
               points_awarded = points_awarded + v_question.pointing_bonus
         where id = v_progress.id
         returning * into v_progress;
        v_message := 'Pointing approved.';
      end if;
    elsif v_progress.pointing_status = 'approved' then
      v_message := 'A pointing check was already awarded; the rejection changed nothing.';
    else
      update public.progress set pointing_status = 'rejected'
       where id = v_progress.id
       returning * into v_progress;
      v_message := 'Pointing rejected.';
    end if;
  end if;

  update public.submissions
     set status = v_decision,
         review_note = v_note,
         reviewed_by = v_admin_id,
         reviewed_at = now()
   where id = v_submission.id;

  perform public.log_admin_action(
    'review_submission',
    'submission',
    v_submission.id::text,
    jsonb_build_object(
      'decision', v_decision,
      'kind', v_submission.kind,
      'team_id', v_submission.team_id,
      'question_id', v_submission.question_id,
      'note', v_note,
      'points_awarded', v_points
    )
  );

  return jsonb_build_object(
    'result', v_decision,
    'kind', v_submission.kind,
    'team_id', v_submission.team_id,
    'question_id', v_submission.question_id,
    'points_awarded', v_points,
    'progress_status', v_progress.status,
    'pointing_status', v_progress.pointing_status,
    'message', v_message
  );
end;
$$;

comment on function public.admin_review_submission(uuid, text, text) is
  'Admin: approve/reject a pending answer or pointing submission and audit it.';

-- Admin override for a team's section lock.
create or replace function public.admin_set_section_unlock(
  p_team_id uuid,
  p_section_id uuid,
  p_unlocked boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid;
begin
  v_admin_id := public.require_admin();

  if p_unlocked is null then
    raise exception 'admin_set_section_unlock: unlocked must be true or false';
  end if;

  if not exists (select 1 from public.teams where id = p_team_id) then
    raise exception 'admin_set_section_unlock: team not found';
  end if;

  if not exists (select 1 from public.sections where id = p_section_id) then
    raise exception 'admin_set_section_unlock: section not found';
  end if;

  if p_unlocked then
    -- Keep an existing (automatic or earlier override) row untouched.
    insert into public.section_unlocks (team_id, section_id, unlocked_by)
    values (p_team_id, p_section_id, v_admin_id)
    on conflict (team_id, section_id) do nothing;
  else
    delete from public.section_unlocks
     where team_id = p_team_id
       and section_id = p_section_id;
  end if;

  perform public.log_admin_action(
    'set_section_unlock',
    'team',
    p_team_id::text,
    jsonb_build_object('section_id', p_section_id, 'unlocked', p_unlocked)
  );
end;
$$;

comment on function public.admin_set_section_unlock(uuid, uuid, boolean) is
  'Admin: unlock or lock one section for one team and audit it.';

-- Reopen a stuck (unsolved) question: clear attempts and failed state, and
-- close any pending submission with a note the team can read.
create or replace function public.admin_reset_question(
  p_team_id uuid,
  p_question_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid;
  v_progress public.progress%rowtype;
  v_rejected integer := 0;
begin
  v_admin_id := public.require_admin();

  if not exists (select 1 from public.teams where id = p_team_id) then
    raise exception 'admin_reset_question: team not found';
  end if;

  if not exists (select 1 from public.questions where id = p_question_id) then
    raise exception 'admin_reset_question: question not found';
  end if;

  select *
    into v_progress
    from public.progress
   where team_id = p_team_id
     and question_id = p_question_id
     for update;

  -- Solved questions are final; resetting would let a team re-earn points.
  if found and v_progress.status = 'solved' then
    raise exception 'admin_reset_question: solved questions cannot be reset';
  end if;

  update public.submissions
     set status = 'rejected',
         review_note = 'Question reset by an organizer.',
         reviewed_by = v_admin_id,
         reviewed_at = now()
   where team_id = p_team_id
     and question_id = p_question_id
     and status = 'pending';
  get diagnostics v_rejected = row_count;

  if v_progress.id is not null then
    update public.progress
       set status = 'available',
           attempts_used = 0,
           -- A pending pointing request was just rejected above.
           pointing_status = case
             when pointing_status = 'requested' then 'rejected'
             else pointing_status
           end
     where id = v_progress.id;
  end if;

  perform public.log_admin_action(
    'reset_question',
    'team',
    p_team_id::text,
    jsonb_build_object(
      'question_id', p_question_id,
      'rejected_submissions', v_rejected
    )
  );
end;
$$;

comment on function public.admin_reset_question(uuid, uuid) is
  'Admin: clear attempts/failed state of an unsolved question, reject pending rows, audit.';

-- Replace the bcrypt join-code hash. The plain code is never stored, returned
-- or audited. `extensions` is on the search path because Supabase installs
-- pgcrypto there (same reason as validate_join_code).
create or replace function public.admin_rotate_join_code(p_code text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_admin_id uuid;
  v_code text;
begin
  v_admin_id := public.require_admin();

  v_code := btrim(coalesce(p_code, ''));
  if length(v_code) < 6 or length(v_code) > 128 then
    raise exception 'admin_rotate_join_code: code must be 6-128 characters';
  end if;

  insert into public.game_config (key, value)
  values ('join_code_hash', to_jsonb(crypt(v_code, gen_salt('bf'))))
  on conflict (key) do update set value = excluded.value;

  perform public.log_admin_action(
    'rotate_join_code',
    'game_config',
    'join_code_hash',
    jsonb_build_object('rotated', true)
  );
end;
$$;

comment on function public.admin_rotate_join_code(text) is
  'Admin: bcrypt-hash a new join code into game_config and audit the rotation.';

-- Update one of the documented game_config keys. join_code_hash is not here:
-- use admin_rotate_join_code so the plain code is never written.
create or replace function public.admin_set_config(
  p_key text,
  p_value jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid;
  v_key text;
begin
  v_admin_id := public.require_admin();

  v_key := btrim(coalesce(p_key, ''));

  if v_key not in (
    'event_name', 'registration_open', 'map_image_url', 'map_width', 'map_height'
  ) then
    raise exception 'admin_set_config: unknown config key %', v_key;
  end if;

  if p_value is null then
    raise exception 'admin_set_config: value is required';
  end if;

  if v_key = 'registration_open' then
    if jsonb_typeof(p_value) <> 'boolean' then
      raise exception 'admin_set_config: registration_open must be a boolean';
    end if;
  elsif v_key in ('map_width', 'map_height') then
    if jsonb_typeof(p_value) <> 'number'
       or (p_value #>> '{}')::numeric <= 0
       or (p_value #>> '{}')::numeric <> trunc((p_value #>> '{}')::numeric) then
      raise exception 'admin_set_config: % must be a positive integer', v_key;
    end if;
  elsif jsonb_typeof(p_value) <> 'string' or btrim(p_value #>> '{}') = '' then
    raise exception 'admin_set_config: % must be a non-empty string', v_key;
  end if;

  insert into public.game_config (key, value)
  values (v_key, p_value)
  on conflict (key) do update set value = excluded.value;

  perform public.log_admin_action(
    'set_config',
    'game_config',
    v_key,
    jsonb_build_object('value', p_value)
  );
end;
$$;

comment on function public.admin_set_config(text, jsonb) is
  'Admin: update a whitelisted game_config key with type validation and audit.';

-- Service-role helper for the admin-team-reset Edge Function. Supabase's Auth
-- admin API cannot revoke a user's sessions by user id (global sign-out still
-- authenticates as the target user), so the function deletes the team's auth
-- sessions; refresh tokens cascade. Access tokens already issued stay valid
-- until they expire, exactly as with a normal sign-out.
create or replace function public.revoke_team_sessions(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_team_id is null then
    raise exception 'revoke_team_sessions: missing team id';
  end if;

  delete from auth.sessions where user_id = p_team_id;
end;
$$;

comment on function public.revoke_team_sessions(uuid) is
  'Service-role only: delete a team''s auth sessions so its refresh tokens stop working.';


-- -----------------------------------------------------------------------------
-- Content and storage backend (T18, DATA_MODEL 3/7/8, SPEC 7, ACCEPTANCE 4)
-- -----------------------------------------------------------------------------
-- Editor workflow this backend enforces: content is drafted inactive, its
-- sub-questions / accepted answers are added, and only then is it activated
-- (is_active false -> true). The validation below is a deferred constraint
-- trigger, i.e. it runs at COMMIT of the writing transaction. That is what
-- lets supabase/seed.sql insert active questions first and their answers /
-- S3 sub-questions later in the same transaction, while a single-statement
-- activation through PostgREST (the content editor) is still checked before
-- the statement returns. Deactivating (is_active true -> false) never raises.
--
-- Rules for an ACTIVE question (validate_question_activation):
--   * check_mode = 'auto' + requires_answer needs >= 1 accepted answer.
--     Continue hops (requires_answer = false) and admin-checked questions
--     are exempt: they never consult accepted_answers the same way.
--   * has_pointing_task needs a positive pointing_bonus.
--   * An S3 main question needs 5-7 ACTIVE sub-questions. "S3 main" means a
--     main question in the seed S3 section (slug 'the-constellation-chase',
--     a stable identifier; sections are reordered by sort_order, never by
--     rewriting slugs) or any main question that has sub-questions at all
--     (S3-shaped). Inactive sub-questions do not count.
-- The same invariant is re-checked when a sub-question changes under an
-- already-active parent (deactivating/deleting/moving a child, or adding an
-- 8th) and when the last accepted answer of an active auto-checked question
-- is deleted or moved away: deactivate the parent/question first, then edit.
-- Soft-delete only: nothing here hard-deletes content, and progress /
-- submissions rows keep their FK restrict protection (see README section 11).
--
-- Audit: AFTER INSERT/UPDATE/DELETE triggers on the five direct-CRUD content
-- tables append admin_actions rows for the calling admin (the T13 pattern:
-- admin_id = auth.uid(), actor gated on is_admin()). Seed/superuser writes
-- carry no admin JWT, so they write no audit rows. game_config is excluded:
-- it is only edited through admin_set_config / admin_rotate_join_code, which
-- already log (a trigger there would double-log every T13 action). Details
-- never carry sensitive values: accepted_answers rows log only question_id,
-- never the answer text.

-- The activation invariant for one question. No-op for missing/inactive rows.
create or replace function public.validate_question_activation(p_question_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_q public.questions%rowtype;
  v_is_s3_main boolean;
  v_active_children integer;
begin
  select q.*
    into v_q
    from public.questions q
   where q.id = p_question_id;

  if not found or not v_q.is_active then
    return;
  end if;

  if v_q.has_pointing_task and v_q.pointing_bonus <= 0 then
    raise exception 'questions: question % has a pointing task but pointing_bonus is %, a positive bonus is required to activate it',
      v_q.id, v_q.pointing_bonus using errcode = '23514';
  end if;

  if v_q.check_mode = 'auto' and v_q.requires_answer
     and not exists (
       select 1 from public.accepted_answers a where a.question_id = v_q.id
     ) then
    raise exception 'questions: auto-checked question % requires_answer but has no accepted answers; an active auto-checked question requires at least one accepted answer',
      v_q.id using errcode = '23514';
  end if;

  if v_q.parent_id is null then
    select
      exists (
        select 1 from public.sections s
         where s.id = v_q.section_id and s.slug = 'the-constellation-chase'
      )
      or exists (
        select 1 from public.questions c where c.parent_id = v_q.id
      )
      into v_is_s3_main;

    if v_is_s3_main then
      select count(*)::integer
        into v_active_children
        from public.questions c
       where c.parent_id = v_q.id and c.is_active;

      if v_active_children not between 5 and 7 then
        raise exception 'questions: S3 main question % must have 5-7 active sub-questions to be active (has %)',
          v_q.id, v_active_children using errcode = '23514';
      end if;
    end if;
  end if;
end;
$$;

comment on function public.validate_question_activation(uuid) is
  'Internal (T18): raise unless an active question satisfies the auto-answer, pointing-bonus and S3 5-7 children rules.';

-- Deferred question trigger: the question itself (INSERT/UPDATE) plus its
-- parent when a sub-question is inserted, moved, deactivated or deleted.
create or replace function public.trigger_validate_question_activation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.parent_id is not null then
      perform public.validate_question_activation(old.parent_id);
    end if;
    return old;
  end if;

  perform public.validate_question_activation(new.id);

  if tg_op = 'UPDATE' and old.parent_id is not null
     and old.parent_id is distinct from new.parent_id then
    perform public.validate_question_activation(old.parent_id);
  end if;

  if new.parent_id is not null then
    perform public.validate_question_activation(new.parent_id);
  end if;

  return new;
end;
$$;

create constraint trigger questions_validate_activation
  after insert or update or delete on public.questions
  deferrable initially deferred
  for each row execute function public.trigger_validate_question_activation();

-- Deferred accepted-answer trigger: deleting/moving away the last answer of
-- an active auto-checked question would leave it unanswerable, so re-check
-- the old owner question (deactivate it first if this is intentional).
create or replace function public.trigger_validate_accepted_answer_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.validate_question_activation(old.question_id);
    return old;
  end if;

  if old.question_id is distinct from new.question_id then
    perform public.validate_question_activation(old.question_id);
  end if;

  return new;
end;
$$;

create constraint trigger accepted_answers_validate_activation
  after update or delete on public.accepted_answers
  deferrable initially deferred
  for each row execute function public.trigger_validate_accepted_answer_change();

-- Append one admin_actions row for a direct content CRUD by an admin session.
create or replace function public.audit_content_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur jsonb;
  v_prev jsonb;
  v_singular text;
  v_action text;
  v_details jsonb;
begin
  if auth.uid() is null or not public.is_admin() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  v_cur := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_prev := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;

  v_singular := case tg_table_name
    when 'sections' then 'section'
    when 'questions' then 'question'
    when 'story_pages' then 'story_page'
    when 'media' then 'media'
    when 'accepted_answers' then 'accepted_answer'
    else tg_table_name
  end;

  v_action := case tg_op
    when 'INSERT' then 'create_' || v_singular
    when 'UPDATE' then 'update_' || v_singular
    else 'delete_' || v_singular
  end;

  v_details := case tg_table_name
    when 'sections' then jsonb_build_object(
      'slug', v_cur -> 'slug', 'title', v_cur -> 'title',
      'sort_order', v_cur -> 'sort_order', 'progression', v_cur -> 'progression',
      'is_active', v_cur -> 'is_active',
      'previous_is_active', v_prev -> 'is_active')
    when 'questions' then jsonb_build_object(
      'title', v_cur -> 'title', 'section_id', v_cur -> 'section_id',
      'parent_id', v_cur -> 'parent_id', 'check_mode', v_cur -> 'check_mode',
      'requires_answer', v_cur -> 'requires_answer',
      'has_pointing_task', v_cur -> 'has_pointing_task',
      'pointing_bonus', v_cur -> 'pointing_bonus',
      'is_active', v_cur -> 'is_active',
      'previous_is_active', v_prev -> 'is_active')
    when 'story_pages' then jsonb_build_object(
      'question_id', v_cur -> 'question_id', 'title', v_cur -> 'title',
      'sort_order', v_cur -> 'sort_order')
    when 'media' then jsonb_build_object(
      'question_id', v_cur -> 'question_id',
      'story_page_id', v_cur -> 'story_page_id',
      'url', v_cur -> 'url', 'alt', v_cur -> 'alt',
      'sort_order', v_cur -> 'sort_order')
    when 'accepted_answers' then jsonb_build_object(
      'question_id', v_cur -> 'question_id')
    else '{}'::jsonb
  end;

  insert into public.admin_actions (admin_id, action, target_type, target_id, details)
  values (auth.uid(), v_action, tg_table_name, v_cur ->> 'id', v_details);

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function public.audit_content_change() is
  'Internal (T18): audit direct admin CRUD on content tables into admin_actions (no answer text).';

create trigger sections_audit_content
  after insert or update or delete on public.sections
  for each row execute function public.audit_content_change();

create trigger questions_audit_content
  after insert or update or delete on public.questions
  for each row execute function public.audit_content_change();

create trigger story_pages_audit_content
  after insert or update or delete on public.story_pages
  for each row execute function public.audit_content_change();

create trigger media_audit_content
  after insert or update or delete on public.media
  for each row execute function public.audit_content_change();

create trigger accepted_answers_audit_content
  after insert or update or delete on public.accepted_answers
  for each row execute function public.audit_content_change();

-- Storage (DATA_MODEL 8): bucket hth-media, public read, no listing.
--   * public = true: anyone may fetch an object by its public URL. Teams
--     only ever receive URLs through get_section_content.
--   * No listing for anon or teams: there is no SELECT policy for them on
--     storage.objects. SELECT is admin-only (authenticated + is_admin()) --
--     that policy is also what makes admin UPDATE/DELETE work at all under
--     Postgres RLS (a row must pass a SELECT policy to be updated/deleted;
--     verified on PGlite: with write policies alone an admin DELETE
--     silently affects 0 rows). So admins can list (housekeeping), the
--     public cannot. On a real Supabase project, check pg_policies for
--     storage.objects and remove any pre-existing permissive SELECT policy
--     a dashboard template may have added -- only the policies below may
--     grant access to this bucket.
--   * INSERT/UPDATE/DELETE are admin-only (authenticated + is_admin()).
-- Object path convention for uploads (the editor, T20, generates these):
--   questions/{question_id}/{uuid}.{ext}
--   story/{story_page_id}/{uuid}.{ext}
--   map/{uuid}.{ext}
-- ({uuid} is a fresh gen_random_uuid()/crypto.randomUUID() per file; the
-- extension is the file's lowercase extension. The policies gate who may
-- write, not the shape of the path -- path discipline is the editor's job.)
-- Guarded like the realtime publication below: plain Postgres has no
-- storage schema, every Supabase project does.
do $$
begin
  if exists (
       select 1 from information_schema.tables
        where table_schema = 'storage' and table_name = 'buckets'
     )
     and exists (
       select 1 from information_schema.tables
        where table_schema = 'storage' and table_name = 'objects'
     ) then
    -- Each statement is individually guarded: on a real Supabase project
    -- storage.objects is owned by supabase_storage_admin, so the SQL
    -- editor role (postgres) gets 42501 on ALTER/CREATE POLICY even though
    -- RLS is already enabled there. Skipping with a NOTICE keeps the rest
    -- of the schema (RLS policies, grants) applying; create any skipped
    -- policy from Storage -> Policies in the dashboard if uploads fail.
    begin
      insert into storage.buckets (id, name, public)
      values ('hth-media', 'hth-media', true)
      on conflict (id) do update set name = excluded.name, public = true;
    exception when insufficient_privilege or others then
      raise notice 'hth-media bucket insert skipped (%); create it in Storage if missing', sqlerrm;
    end;

    begin
      execute 'alter table storage.objects enable row level security';
    exception when insufficient_privilege or others then
      raise notice 'storage.objects RLS enable skipped (%); already enabled on Supabase by default', sqlerrm;
    end;

    begin
      execute 'drop policy if exists hth_media_admin_select on storage.objects';
      execute 'create policy hth_media_admin_select on storage.objects'
        || ' for select to authenticated'
        || ' using (bucket_id = ''hth-media'' and public.is_admin())';
    exception when others then
      raise notice 'hth_media_admin_select policy skipped (%); add it in Storage -> Policies if uploads fail', sqlerrm;
    end;

    begin
      execute 'drop policy if exists hth_media_admin_insert on storage.objects';
      execute 'create policy hth_media_admin_insert on storage.objects'
        || ' for insert to authenticated'
        || ' with check (bucket_id = ''hth-media'' and public.is_admin())';
    exception when others then
      raise notice 'hth_media_admin_insert policy skipped (%); add it in Storage -> Policies if uploads fail', sqlerrm;
    end;

    begin
      execute 'drop policy if exists hth_media_admin_update on storage.objects';
      execute 'create policy hth_media_admin_update on storage.objects'
        || ' for update to authenticated'
        || ' using (bucket_id = ''hth-media'' and public.is_admin())'
        || ' with check (bucket_id = ''hth-media'' and public.is_admin())';
    exception when others then
      raise notice 'hth_media_admin_update policy skipped (%); add it in Storage -> Policies if uploads fail', sqlerrm;
    end;

    begin
      execute 'drop policy if exists hth_media_admin_delete on storage.objects';
      execute 'create policy hth_media_admin_delete on storage.objects'
        || ' for delete to authenticated'
        || ' using (bucket_id = ''hth-media'' and public.is_admin())';
    exception when others then
      raise notice 'hth_media_admin_delete policy skipped (%); add it in Storage -> Policies if uploads fail', sqlerrm;
    end;
  end if;
end $$;


-- -----------------------------------------------------------------------------
-- Row Level Security (DATA_MODEL 7)
-- -----------------------------------------------------------------------------
alter table public.teams enable row level security;
alter table public.sections enable row level security;
alter table public.questions enable row level security;
alter table public.story_pages enable row level security;
alter table public.media enable row level security;
alter table public.accepted_answers enable row level security;
alter table public.game_config enable row level security;
alter table public.progress enable row level security;
alter table public.section_unlocks enable row level security;
alter table public.submissions enable row level security;
alter table public.admin_actions enable row level security;

-- teams: a team reads its own row; admins read and update every row.
create policy teams_select_own on public.teams
  for select to authenticated
  using (id = (select auth.uid()));

create policy teams_admin_select on public.teams
  for select to authenticated
  using (public.is_admin());

create policy teams_admin_update on public.teams
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Content tables: admin-only, all operations. Teams have no policy.
create policy sections_admin_all on public.sections
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy questions_admin_all on public.questions
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy story_pages_admin_all on public.story_pages
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy media_admin_all on public.media
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy accepted_answers_admin_all on public.accepted_answers
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy game_config_admin_all on public.game_config
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Team progress tables: teams read their own rows, admins read all.
-- No insert/update/delete policies: writes only happen through
-- security-definer RPCs (T08/T13) or the service role.
create policy progress_select_own on public.progress
  for select to authenticated
  using (team_id = (select auth.uid()));

create policy progress_admin_select on public.progress
  for select to authenticated
  using (public.is_admin());

create policy section_unlocks_select_own on public.section_unlocks
  for select to authenticated
  using (team_id = (select auth.uid()));

create policy section_unlocks_admin_select on public.section_unlocks
  for select to authenticated
  using (public.is_admin());

create policy submissions_select_own on public.submissions
  for select to authenticated
  using (team_id = (select auth.uid()));

create policy submissions_admin_select on public.submissions
  for select to authenticated
  using (public.is_admin());

-- Audit log: admin read only; written by RPCs.
create policy admin_actions_admin_select on public.admin_actions
  for select to authenticated
  using (public.is_admin());


-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
-- RLS is the row gate; grants are the table gate. anon gets nothing, so even a
-- missing policy cannot leak a table. `authenticated` gets exactly what the
-- policy matrix can use. The service role bypasses RLS for Edge Functions and
-- provisioning. (Supabase creates these roles; the schema targets Supabase.)
grant usage on schema public to anon, authenticated, service_role;

revoke all on table
  public.teams,
  public.sections,
  public.questions,
  public.story_pages,
  public.media,
  public.accepted_answers,
  public.game_config,
  public.progress,
  public.section_unlocks,
  public.submissions,
  public.admin_actions
from anon;

-- Every role inherits PUBLIC, so clear PUBLIC grants as well; the explicit
-- grants below restore access for authenticated and service_role only.
revoke all on table
  public.teams,
  public.sections,
  public.questions,
  public.story_pages,
  public.media,
  public.accepted_answers,
  public.game_config,
  public.progress,
  public.section_unlocks,
  public.submissions,
  public.admin_actions
from public;

-- Teams read their own row; admins update it via the admin policy.
grant select, update on table public.teams to authenticated;

-- Admin-managed content (RLS restricts every operation to admins).
grant select, insert, update, delete on table
  public.sections,
  public.questions,
  public.story_pages,
  public.media,
  public.accepted_answers,
  public.game_config
to authenticated;

-- Read-only for teams/admins; writes go through RPCs.
grant select on table
  public.progress,
  public.section_unlocks,
  public.submissions,
  public.admin_actions
to authenticated;

grant all on table
  public.teams,
  public.sections,
  public.questions,
  public.story_pages,
  public.media,
  public.accepted_answers,
  public.game_config,
  public.progress,
  public.section_unlocks,
  public.submissions,
  public.admin_actions
to service_role;

-- Views: admin surfaces only. anon keeps no privilege.
revoke all on table
  public.team_scores,
  public.team_progress_view,
  public.pending_submissions_view,
  public.admin_overview_view
from anon, public;

grant select on table
  public.team_scores,
  public.team_progress_view,
  public.pending_submissions_view,
  public.admin_overview_view
to authenticated, service_role;

-- Registration RPCs (T04): service_role only. Functions get EXECUTE for
-- PUBLIC by default; revoke it or anon/authenticated inherit it.
revoke all on function public.validate_join_code(text)
  from public, anon, authenticated;
revoke all on function public.provision_team(uuid, citext, text)
  from public, anon, authenticated;

grant execute on function public.validate_join_code(text) to service_role;
grant execute on function public.provision_team(uuid, citext, text) to service_role;

-- Game read RPCs (T06): contestant sessions only. anon and PUBLIC keep no
-- EXECUTE. The internal helpers are never callable directly.
revoke all on function public.get_team_state() from public, anon, authenticated;
revoke all on function public.get_section_content(uuid) from public, anon, authenticated;
revoke all on function public.heartbeat() from public, anon, authenticated;

grant execute on function public.get_team_state() to authenticated;
grant execute on function public.get_section_content(uuid) to authenticated;
grant execute on function public.heartbeat() to authenticated;

revoke all on function public.current_team_id() from public, anon, authenticated;
revoke all on function public.section_is_unlocked(uuid, uuid) from public, anon, authenticated;
revoke all on function public.is_question_visible(uuid, uuid) from public, anon, authenticated;

-- Answer engine RPCs (T08): contestant sessions only. The normalization and
-- section-completion helpers stay internal (called from security definer RPCs).
revoke all on function public.submit_answer(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_story_hop(uuid) from public, anon, authenticated;
revoke all on function public.request_pointing(uuid) from public, anon, authenticated;
revoke all on function public.normalize_answer(text) from public, anon, authenticated;
revoke all on function public.complete_section_if_done(uuid, uuid) from public, anon, authenticated;

grant execute on function public.submit_answer(uuid, text) to authenticated;
grant execute on function public.complete_story_hop(uuid) to authenticated;
grant execute on function public.request_pointing(uuid) to authenticated;

-- Admin RPCs (T13): authenticated at the grant level, admin-only in the body
-- (require_admin checks the is_admin claim, so team sessions are denied).
-- The helpers and the session-revoke function are never callable by a client.
revoke all on function public.require_admin() from public, anon, authenticated;
revoke all on function public.log_admin_action(text, text, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.revoke_team_sessions(uuid) from public, anon, authenticated;

revoke all on function public.admin_review_submission(uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.admin_set_section_unlock(uuid, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.admin_reset_question(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.admin_rotate_join_code(text)
  from public, anon, authenticated;
revoke all on function public.admin_set_config(text, jsonb)
  from public, anon, authenticated;

grant execute on function public.admin_review_submission(uuid, text, text) to authenticated;
grant execute on function public.admin_set_section_unlock(uuid, uuid, boolean) to authenticated;
grant execute on function public.admin_reset_question(uuid, uuid) to authenticated;
grant execute on function public.admin_rotate_join_code(text) to authenticated;
grant execute on function public.admin_set_config(text, jsonb) to authenticated;

grant execute on function public.revoke_team_sessions(uuid) to service_role;

-- Content validation helper (T18): internal only, called from the security
-- definer trigger functions. The trigger functions themselves keep the
-- default EXECUTE (like set_updated_at) -- they cannot be called directly.
revoke all on function public.validate_question_activation(uuid)
  from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- Realtime (DATA_MODEL 9)
-- -----------------------------------------------------------------------------
-- Supabase streams postgres_changes from the `supabase_realtime` publication.
-- Realtime evaluates each subscriber's RLS SELECT policies, so the policies
-- above already scope the stream: a team session receives only its own teams,
-- progress, section_unlocks and submissions rows, an admin (JWT
-- app_metadata.is_admin) receives all of them, and anon receives nothing
-- because it has no table privileges and no policy.
--
-- The publication exists in every Supabase project but not on plain Postgres
-- (PGlite, CI), so only add to it when present. A table can only be added once,
-- so skip tables that are already members.
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['teams', 'section_unlocks', 'progress', 'submissions']
    loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- Accepted answers must normalize to something checkable (V3 defect 1):
-- an alias like '☀' would otherwise be "correct" for any punctuation-only
-- submission once empty-normalizing answers stop consuming attempts.
create or replace function public.validate_accepted_answer_text()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.normalize_answer(new.answer) = '' then
    raise exception 'accepted answer must contain at least one letter or digit'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists accepted_answers_nonempty on public.accepted_answers;
create trigger accepted_answers_nonempty
  before insert or update of answer on public.accepted_answers
  for each row execute function public.validate_accepted_answer_text();

revoke all on function public.validate_accepted_answer_text() from public, anon, authenticated;
