-- =============================================================================
-- HTH 2027 - seed content (T03)
-- =============================================================================
-- Placeholder game content for development and mock fixtures. Real puzzles are
-- entered through the admin content editor later.
--
-- Apply after supabase_schema.sql:
--   supabase db reset
--   or paste into the Supabase SQL editor after the schema.
--
-- Idempotent: rows use fixed UUIDs and ON CONFLICT DO NOTHING, so re-running
-- the seed keeps admin edits. Use `supabase db reset` for a clean rebuild.
--
-- Join code: HTH2027 (bcrypt). Verify with:
--   select (value #>> '{}') = crypt('HTH2027', value #>> '{}') as matches
--   from public.game_config where key = 'join_code_hash';
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Game configuration
-- -----------------------------------------------------------------------------
insert into public.game_config (key, value) values
  ('event_name', to_jsonb('Hunting the Heavens 2027'::text)),
  ('registration_open', to_jsonb(true)),
  -- bcrypt of HTH2027; never store the plain code.
  ('join_code_hash', to_jsonb(crypt('HTH2027', gen_salt('bf')))),
  -- Placeholder until the club uploads the real campus map (T18/T21).
  ('map_image_url', to_jsonb('https://placehold.co/1600x1000/0b0b12/e8e6f0?text=HTH+2027+Campus+Map'::text)),
  ('map_width', to_jsonb(1600)),
  ('map_height', to_jsonb(1000))
on conflict (key) do nothing;


-- -----------------------------------------------------------------------------
-- Sections
-- -----------------------------------------------------------------------------
insert into public.sections (id, slug, title, intro_md, sort_order, progression) values
  (
    'aa000000-0000-4000-8000-000000000001',
    'time-place-object',
    'Time, Place, Object',
    'Three riddles point to a time, a place and an object. Submit each answer; an organizer will verify it.',
    1,
    'open'
  ),
  (
    'aa000000-0000-4000-8000-000000000002',
    'the-wiki-hop',
    'The Wiki Hop',
    'Follow the chain. Each hop opens the next; some hops only need a Continue.',
    2,
    'sequential'
  ),
  (
    'aa000000-0000-4000-8000-000000000003',
    'the-constellation-chase',
    'The Constellation Chase',
    'Each main question hides a constellation. Solve its sub-questions in order to reveal the map points, then name the constellation.',
    3,
    'sequential'
  )
on conflict (id) do nothing;


-- -----------------------------------------------------------------------------
-- Section 1 - Time, Place, Object (3 questions, one pointing task)
-- -----------------------------------------------------------------------------
insert into public.questions (
  id, section_id, sort_order, title, prompt_md, points, max_attempts,
  check_mode, requires_answer, has_pointing_task, pointing_bonus, solution_meta
) values
  (
    'b1000000-0000-4000-8000-000000000001',
    'aa000000-0000-4000-8000-000000000001',
    1,
    'The Long Exposure',
    'I am how long sunlight takes to reach Earth, to the nearest minute. How many minutes am I?',
    100, 2, 'admin', true, false, 0,
    '{"time": "8 minutes", "place": "The Sun", "object": "Sunlight"}'::jsonb
  ),
  (
    'b1000000-0000-4000-8000-000000000002',
    'aa000000-0000-4000-8000-000000000001',
    2,
    'The Quiet Room',
    'I am the place on campus where the telescopes are kept and the dome opens to the sky. Where am I?',
    100, 2, 'admin', true, true, 25,
    '{"time": "Midnight", "place": "The Observatory", "object": "Telescope"}'::jsonb
  ),
  (
    'b1000000-0000-4000-8000-000000000003',
    'aa000000-0000-4000-8000-000000000001',
    3,
    'The Brass Circle',
    'I am the object that finds north by day and the pole star by night. What am I?',
    100, 2, 'admin', true, false, 0,
    '{"time": "Dawn", "place": "The Quad", "object": "Compass"}'::jsonb
  )
on conflict (id) do nothing;

insert into public.accepted_answers (id, question_id, answer) values
  ('d1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', '8'),
  ('d1000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000001', '8 minutes'),
  ('d1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000001', 'eight minutes'),
  ('d1000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-000000000002', 'observatory'),
  ('d1000000-0000-4000-8000-000000000005', 'b1000000-0000-4000-8000-000000000002', 'the observatory'),
  ('d1000000-0000-4000-8000-000000000006', 'b1000000-0000-4000-8000-000000000003', 'compass'),
  ('d1000000-0000-4000-8000-000000000007', 'b1000000-0000-4000-8000-000000000003', 'a compass')
on conflict (id) do nothing;


-- -----------------------------------------------------------------------------
-- Section 2 - The Wiki Hop (4 hops, hop 3 is a no-answer Continue)
-- -----------------------------------------------------------------------------
insert into public.questions (
  id, section_id, sort_order, title, prompt_md, points, max_attempts,
  check_mode, requires_answer
) values
  (
    'b2000000-0000-4000-8000-000000000001',
    'aa000000-0000-4000-8000-000000000002',
    1,
    'Hop 1: The First Thread',
    'The trail begins with the word for how a star seems to shift as Earth moves. What is it?',
    50, 2, 'auto', true
  ),
  (
    'b2000000-0000-4000-8000-000000000002',
    'aa000000-0000-4000-8000-000000000002',
    2,
    'Hop 2: The Spectrum',
    'What do you call the band of colors split from starlight?',
    50, 2, 'auto', true
  ),
  (
    'b2000000-0000-4000-8000-000000000003',
    'aa000000-0000-4000-8000-000000000002',
    3,
    'Hop 3: The Rest Stop',
    'No answer here - read the page and continue when you are ready.',
    25, null, 'auto', false
  ),
  (
    'b2000000-0000-4000-8000-000000000004',
    'aa000000-0000-4000-8000-000000000002',
    4,
    'Hop 4: The Zenith',
    'What is the point of the sky directly overhead called?',
    50, 2, 'auto', true
  )
on conflict (id) do nothing;

insert into public.accepted_answers (id, question_id, answer) values
  ('d2000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'parallax'),
  ('d2000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000002', 'spectrum'),
  ('d2000000-0000-4000-8000-000000000003', 'b2000000-0000-4000-8000-000000000002', 'a spectrum'),
  ('d2000000-0000-4000-8000-000000000004', 'b2000000-0000-4000-8000-000000000004', 'zenith')
on conflict (id) do nothing;

insert into public.story_pages (id, question_id, sort_order, title, body_md) values
  (
    'c2000000-0000-4000-8000-000000000001',
    'b2000000-0000-4000-8000-000000000001',
    1,
    'A Thread Appears',
    'A star seems to lean one way in January and the other way in July. That wiggle has a name, and it is your first thread.'
  ),
  (
    'c2000000-0000-4000-8000-000000000002',
    'b2000000-0000-4000-8000-000000000002',
    1,
    'Splitting the Light',
    'Pass starlight through a prism and it fans out into a rainbow. Each dark line in that rainbow is a fingerprint of an element.'
  ),
  (
    'c2000000-0000-4000-8000-000000000003',
    'b2000000-0000-4000-8000-000000000002',
    2,
    'The Colors',
    'The band itself has a one-word name. It starts with the same letter as the instrument that splits it.'
  ),
  (
    'c2000000-0000-4000-8000-000000000004',
    'b2000000-0000-4000-8000-000000000003',
    1,
    'The Rest Stop',
    'Nothing to answer here. Take a breath, read the sky, and press Continue. The next hop is waiting.'
  ),
  (
    'c2000000-0000-4000-8000-000000000005',
    'b2000000-0000-4000-8000-000000000004',
    1,
    'Overhead',
    'Look straight up. The point directly above you has a name borrowed from Arabic astronomy.'
  )
on conflict (id) do nothing;


-- -----------------------------------------------------------------------------
-- Section 3 - The Constellation Chase (3 mains x 5 sub-questions)
-- Map coordinates are percentages of the map image; each main's points in
-- order trace a simple constellation.
-- -----------------------------------------------------------------------------

-- Main questions (answered only after all children are solved).
insert into public.questions (
  id, section_id, sort_order, title, prompt_md, points, max_attempts,
  check_mode, requires_answer, solution_meta
) values
  (
    'b3000000-0000-4000-8000-000000000001',
    'aa000000-0000-4000-8000-000000000003',
    1,
    'The Hunter',
    'Five campus stops trace a famous winter constellation. Name it once all five are solved.',
    150, null, 'auto', true,
    '{"constellation": "Orion"}'::jsonb
  ),
  (
    'b3000000-0000-4000-8000-000000000002',
    'aa000000-0000-4000-8000-000000000003',
    2,
    'The Queen',
    'Five stops trace a zigzag queen in the northern sky. Name her constellation.',
    150, null, 'auto', true,
    '{"constellation": "Cassiopeia"}'::jsonb
  ),
  (
    'b3000000-0000-4000-8000-000000000003',
    'aa000000-0000-4000-8000-000000000003',
    3,
    'The Swan',
    'Five stops trace a swan flying down the Milky Way. Name it.',
    150, null, 'auto', true,
    '{"constellation": "Cygnus"}'::jsonb
  )
on conflict (id) do nothing;

insert into public.accepted_answers (id, question_id, answer) values
  ('d3000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001', 'orion'),
  ('d3000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000001', 'the hunter'),
  ('d3000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000002', 'cassiopeia'),
  ('d3000000-0000-4000-8000-000000000004', 'b3000000-0000-4000-8000-000000000003', 'cygnus'),
  ('d3000000-0000-4000-8000-000000000005', 'b3000000-0000-4000-8000-000000000003', 'the swan')
on conflict (id) do nothing;

insert into public.story_pages (id, question_id, sort_order, title, body_md) values
  (
    'c3000000-0000-4000-8000-000000000001',
    'b3000000-0000-4000-8000-000000000001',
    1,
    'A Hunter in the Sky',
    'Solve each stop in order. The map draws a line from one solved point to the next; when the shape is complete, name it.'
  ),
  (
    'c3000000-0000-4000-8000-000000000002',
    'b3000000-0000-4000-8000-000000000002',
    1,
    'A Queen in the Sky',
    'Her chair is a zigzag of five bright stars. Follow the stops in order and watch the shape appear.'
  ),
  (
    'c3000000-0000-4000-8000-000000000003',
    'b3000000-0000-4000-8000-000000000003',
    1,
    'A Swan in the Sky',
    'A long neck, wide wings, and a tail star that is really two stars. Trace the stops to find the swan.'
  )
on conflict (id) do nothing;

-- Main 1 - Orion. Points: (18,25) (24,34) (30,43) (36,36) (42,48).
insert into public.questions (
  id, section_id, parent_id, sort_order, title, prompt_md, points, max_attempts,
  check_mode, requires_answer, map_x, map_y, map_label
) values
  ('b3010000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000001', 1, 'Stop 1: Betelgeuse', 'Find the red star name on the chart at the Library.', 20, null, 'auto', true, 18.00, 25.00, 'Library'),
  ('b3010000-0000-4000-8000-000000000002', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000001', 2, 'Stop 2: Rigel', 'The blue-white star over the Student Union.', 20, null, 'auto', true, 24.00, 34.00, 'Student Union'),
  ('b3010000-0000-4000-8000-000000000003', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000001', 3, 'Stop 3: Bellatrix', 'The warrior star by the Science Hall.', 20, null, 'auto', true, 30.00, 43.00, 'Science Hall'),
  ('b3010000-0000-4000-8000-000000000004', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000001', 4, 'Stop 4: Saiph', 'A quiet star at the Fountain.', 20, null, 'auto', true, 36.00, 36.00, 'Fountain'),
  ('b3010000-0000-4000-8000-000000000005', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000001', 5, 'Stop 5: Alnilam', 'The middle belt star, seen from the Observatory.', 20, null, 'auto', true, 42.00, 48.00, 'Observatory')
on conflict (id) do nothing;

insert into public.accepted_answers (id, question_id, answer) values
  ('d3100000-0000-4000-8000-000000000001', 'b3010000-0000-4000-8000-000000000001', 'betelgeuse'),
  ('d3100000-0000-4000-8000-000000000002', 'b3010000-0000-4000-8000-000000000002', 'rigel'),
  ('d3100000-0000-4000-8000-000000000003', 'b3010000-0000-4000-8000-000000000003', 'bellatrix'),
  ('d3100000-0000-4000-8000-000000000004', 'b3010000-0000-4000-8000-000000000004', 'saiph'),
  ('d3100000-0000-4000-8000-000000000005', 'b3010000-0000-4000-8000-000000000005', 'alnilam')
on conflict (id) do nothing;

-- Main 2 - Cassiopeia. Points: (60,20) (64,30) (68,22) (72,32) (76,24).
insert into public.questions (
  id, section_id, parent_id, sort_order, title, prompt_md, points, max_attempts,
  check_mode, requires_answer, map_x, map_y, map_label
) values
  ('b3020000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000002', 1, 'Stop 1: Schedar', 'The bright heart of the queen, by the Chapel.', 20, null, 'auto', true, 60.00, 20.00, 'Chapel'),
  ('b3020000-0000-4000-8000-000000000002', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000002', 2, 'Stop 2: Caph', 'A hand of the queen, at the Gymnasium.', 20, null, 'auto', true, 64.00, 30.00, 'Gymnasium'),
  ('b3020000-0000-4000-8000-000000000003', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000002', 3, 'Stop 3: Ruchbah', 'The knee of the queen, by the Greenhouse.', 20, null, 'auto', true, 68.00, 22.00, 'Greenhouse'),
  ('b3020000-0000-4000-8000-000000000004', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000002', 4, 'Stop 4: Segin', 'The far hand, over the Parking Lot.', 20, null, 'auto', true, 72.00, 32.00, 'Parking Lot'),
  ('b3020000-0000-4000-8000-000000000005', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000002', 5, 'Stop 5: Navi', 'The variable star, from the Clock Tower.', 20, null, 'auto', true, 76.00, 24.00, 'Clock Tower')
on conflict (id) do nothing;

insert into public.accepted_answers (id, question_id, answer) values
  ('d3200000-0000-4000-8000-000000000001', 'b3020000-0000-4000-8000-000000000001', 'schedar'),
  ('d3200000-0000-4000-8000-000000000002', 'b3020000-0000-4000-8000-000000000002', 'caph'),
  ('d3200000-0000-4000-8000-000000000003', 'b3020000-0000-4000-8000-000000000003', 'ruchbah'),
  ('d3200000-0000-4000-8000-000000000004', 'b3020000-0000-4000-8000-000000000004', 'segin'),
  ('d3200000-0000-4000-8000-000000000005', 'b3020000-0000-4000-8000-000000000005', 'navi')
on conflict (id) do nothing;

-- Main 3 - Cygnus. Points: (55,60) (60,66) (65,72) (70,66) (75,60).
insert into public.questions (
  id, section_id, parent_id, sort_order, title, prompt_md, points, max_attempts,
  check_mode, requires_answer, map_x, map_y, map_label
) values
  ('b3030000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000003', 1, 'Stop 1: Deneb', 'The tail of the swan, above the Dorms.', 20, null, 'auto', true, 55.00, 60.00, 'Dorms'),
  ('b3030000-0000-4000-8000-000000000002', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000003', 2, 'Stop 2: Sadr', 'The breast of the swan, by the Dining Hall.', 20, null, 'auto', true, 60.00, 66.00, 'Dining Hall'),
  ('b3030000-0000-4000-8000-000000000003', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000003', 3, 'Stop 3: Gienah', 'A wing tip, at the Lake.', 20, null, 'auto', true, 65.00, 72.00, 'Lake'),
  ('b3030000-0000-4000-8000-000000000004', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000003', 4, 'Stop 4: Albireo', 'The golden beak, on the Bridge.', 20, null, 'auto', true, 70.00, 66.00, 'Bridge'),
  ('b3030000-0000-4000-8000-000000000005', 'aa000000-0000-4000-8000-000000000003', 'b3000000-0000-4000-8000-000000000003', 5, 'Stop 5: Delta Cygni', 'The other wing, from the Planetarium.', 20, null, 'auto', true, 75.00, 60.00, 'Planetarium')
on conflict (id) do nothing;

insert into public.accepted_answers (id, question_id, answer) values
  ('d3300000-0000-4000-8000-000000000001', 'b3030000-0000-4000-8000-000000000001', 'deneb'),
  ('d3300000-0000-4000-8000-000000000002', 'b3030000-0000-4000-8000-000000000002', 'sadr'),
  ('d3300000-0000-4000-8000-000000000003', 'b3030000-0000-4000-8000-000000000003', 'gienah'),
  ('d3300000-0000-4000-8000-000000000004', 'b3030000-0000-4000-8000-000000000004', 'albireo'),
  ('d3300000-0000-4000-8000-000000000005', 'b3030000-0000-4000-8000-000000000005', 'delta cygni')
on conflict (id) do nothing;

commit;
