/**
 * Mock game content, mirroring `supabase/seed.sql` and `supabase/seed-demo.sql`.
 *
 * These are data, not UI copy: the screens read every section title, prompt,
 * story page and map label from the adapter, exactly as they do from Supabase.
 * No accepted answers live here - the read model never sends them, and the
 * mock "server" in `game.js` is the only place they may appear (T09).
 */

export const MOCK_SECTION_IDS = {
  s1: 'aa000000-0000-4000-8000-000000000001',
  s2: 'aa000000-0000-4000-8000-000000000002',
  s3: 'aa000000-0000-4000-8000-000000000003',
}

/** `game_config` map rows from the seed. */
export const MOCK_MAP = {
  image_url: 'https://placehold.co/1600x1000/0b0b12/e8e6f0?text=HTH+2027+Campus+Map',
  width: 1600,
  height: 1000,
}

const S1 = MOCK_SECTION_IDS.s1
const S2 = MOCK_SECTION_IDS.s2
const S3 = MOCK_SECTION_IDS.s3

export const MOCK_SECTIONS = [
  {
    id: S1,
    slug: 'time-place-object',
    title: 'Time, Place, Object',
    intro_md:
      'Three riddles point to a time, a place and an object. Submit each answer; an organizer will verify it.',
    sort_order: 1,
    progression: 'open',
    is_active: true,
  },
  {
    id: S2,
    slug: 'the-wiki-hop',
    title: 'The Wiki Hop',
    intro_md:
      'Follow the chain. Each hop opens the next; some hops only need a Continue.',
    sort_order: 2,
    progression: 'sequential',
    is_active: true,
  },
  {
    id: S3,
    slug: 'the-constellation-chase',
    title: 'The Constellation Chase',
    intro_md:
      'Each main question hides a constellation. Solve its sub-questions in order to reveal the map points, then name the constellation.',
    sort_order: 3,
    progression: 'sequential',
    is_active: true,
  },
]

/**
 * Question rows. Fields mirror the `questions` table columns the read model
 * exposes; `is_active` is kept for the visibility rules.
 */
function question(row) {
  return {
    parent_id: null,
    max_attempts: null,
    check_mode: 'auto',
    requires_answer: true,
    has_pointing_task: false,
    pointing_bonus: 0,
    solution_meta: null,
    map_x: null,
    map_y: null,
    map_label: null,
    is_active: true,
    ...row,
  }
}

const S3_CHILD_PREFIXES = {
  1: 'b3010000-0000-4000-8000-',
  2: 'b3020000-0000-4000-8000-',
  3: 'b3030000-0000-4000-8000-',
}

const S3_MAIN_IDS = {
  1: 'b3000000-0000-4000-8000-000000000001',
  2: 'b3000000-0000-4000-8000-000000000002',
  3: 'b3000000-0000-4000-8000-000000000003',
}

const S3_STOPS = {
  1: [
    ['Stop 1: Betelgeuse', 'Find the red star name on the chart at the Library.', 18, 25, 'Library'],
    ['Stop 2: Rigel', 'The blue-white star over the Student Union.', 24, 34, 'Student Union'],
    ['Stop 3: Bellatrix', 'The warrior star by the Science Hall.', 30, 43, 'Science Hall'],
    ['Stop 4: Saiph', 'A quiet star at the Fountain.', 36, 36, 'Fountain'],
    ['Stop 5: Alnilam', 'The middle belt star, seen from the Observatory.', 42, 48, 'Observatory'],
  ],
  2: [
    ['Stop 1: Schedar', 'The bright heart of the queen, by the Chapel.', 60, 20, 'Chapel'],
    ['Stop 2: Caph', 'A hand of the queen, at the Gymnasium.', 64, 30, 'Gymnasium'],
    ['Stop 3: Ruchbah', 'The knee of the queen, by the Greenhouse.', 68, 22, 'Greenhouse'],
    ['Stop 4: Segin', 'The far hand, over the Parking Lot.', 72, 32, 'Parking Lot'],
    ['Stop 5: Navi', 'The variable star, from the Clock Tower.', 76, 24, 'Clock Tower'],
  ],
  3: [
    ['Stop 1: Deneb', 'The tail of the swan, above the Dorms.', 55, 60, 'Dorms'],
    ['Stop 2: Sadr', 'The breast of the swan, by the Dining Hall.', 60, 66, 'Dining Hall'],
    ['Stop 3: Gienah', 'A wing tip, at the Lake.', 65, 72, 'Lake'],
    ['Stop 4: Albireo', 'The golden beak, on the Bridge.', 70, 66, 'Bridge'],
    ['Stop 5: Delta Cygni', 'The other wing, from the Planetarium.', 75, 60, 'Planetarium'],
  ],
}

const s3Children = Object.entries(S3_STOPS).flatMap(([mainIndex, stops]) =>
  stops.map(([title, prompt, x, y, label], stopIndex) =>
    question({
      id: `${S3_CHILD_PREFIXES[mainIndex]}${String(stopIndex + 1).padStart(12, '0')}`,
      section_id: S3,
      parent_id: S3_MAIN_IDS[mainIndex],
      sort_order: stopIndex + 1,
      title,
      prompt_md: prompt,
      points: 20,
      map_x: x,
      map_y: y,
      map_label: label,
    }),
  ),
)

export const MOCK_QUESTIONS = [
  // Section 1 - Time, Place, Object.
  question({
    id: 'b1000000-0000-4000-8000-000000000001',
    section_id: S1,
    sort_order: 1,
    title: 'The Long Exposure',
    prompt_md:
      'I am how long sunlight takes to reach Earth, to the nearest minute. How many minutes am I?',
    points: 100,
    max_attempts: 2,
    check_mode: 'admin',
    solution_meta: { time: '8 minutes', place: 'The Sun', object: 'Sunlight' },
  }),
  question({
    id: 'b1000000-0000-4000-8000-000000000002',
    section_id: S1,
    sort_order: 2,
    title: 'The Quiet Room',
    prompt_md:
      'I am the place on campus where the telescopes are kept and the dome opens to the sky. Where am I?',
    points: 100,
    max_attempts: 2,
    check_mode: 'admin',
    has_pointing_task: true,
    pointing_bonus: 25,
    solution_meta: { time: 'Midnight', place: 'The Observatory', object: 'Telescope' },
  }),
  question({
    id: 'b1000000-0000-4000-8000-000000000003',
    section_id: S1,
    sort_order: 3,
    title: 'The Brass Circle',
    prompt_md:
      'I am the object that finds north by day and the pole star by night. What am I?',
    points: 100,
    max_attempts: 2,
    check_mode: 'admin',
    solution_meta: { time: 'Dawn', place: 'The Quad', object: 'Compass' },
  }),

  // Section 2 - The Wiki Hop.
  question({
    id: 'b2000000-0000-4000-8000-000000000001',
    section_id: S2,
    sort_order: 1,
    title: 'Hop 1: The First Thread',
    prompt_md:
      'The trail begins with the word for how a star seems to shift as Earth moves. What is it?',
    points: 50,
    max_attempts: 2,
  }),
  question({
    id: 'b2000000-0000-4000-8000-000000000002',
    section_id: S2,
    sort_order: 2,
    title: 'Hop 2: The Spectrum',
    prompt_md: 'What do you call the band of colors split from starlight?',
    points: 50,
    max_attempts: 2,
  }),
  question({
    id: 'b2000000-0000-4000-8000-000000000003',
    section_id: S2,
    sort_order: 3,
    title: 'Hop 3: The Rest Stop',
    prompt_md: 'No answer here - read the page and continue when you are ready.',
    points: 25,
    requires_answer: false,
  }),
  question({
    id: 'b2000000-0000-4000-8000-000000000004',
    section_id: S2,
    sort_order: 4,
    title: 'Hop 4: The Zenith',
    prompt_md: 'What is the point of the sky directly overhead called?',
    points: 50,
    max_attempts: 2,
  }),

  // Section 3 - The Constellation Chase mains, then their stops.
  question({
    id: S3_MAIN_IDS[1],
    section_id: S3,
    sort_order: 1,
    title: 'The Hunter',
    prompt_md:
      'Five campus stops trace a famous winter constellation. Name it once all five are solved.',
    points: 150,
    solution_meta: { constellation: 'Orion' },
  }),
  ...s3Children.filter((child) => child.parent_id === S3_MAIN_IDS[1]),
  question({
    id: S3_MAIN_IDS[2],
    section_id: S3,
    sort_order: 2,
    title: 'The Queen',
    prompt_md:
      'Five stops trace a zigzag queen in the northern sky. Name her constellation.',
    points: 150,
    solution_meta: { constellation: 'Cassiopeia' },
  }),
  ...s3Children.filter((child) => child.parent_id === S3_MAIN_IDS[2]),
  question({
    id: S3_MAIN_IDS[3],
    section_id: S3,
    sort_order: 3,
    title: 'The Swan',
    prompt_md: 'Five stops trace a swan flying down the Milky Way. Name it.',
    points: 150,
    solution_meta: { constellation: 'Cygnus' },
  }),
  ...s3Children.filter((child) => child.parent_id === S3_MAIN_IDS[3]),
]

export const MOCK_STORY_PAGES = [
  {
    id: 'c2000000-0000-4000-8000-000000000001',
    question_id: 'b2000000-0000-4000-8000-000000000001',
    sort_order: 1,
    title: 'A Thread Appears',
    body_md:
      'A star seems to lean one way in January and the other way in July. That wiggle has a name, and it is your first thread.',
  },
  {
    id: 'c2000000-0000-4000-8000-000000000002',
    question_id: 'b2000000-0000-4000-8000-000000000002',
    sort_order: 1,
    title: 'Splitting the Light',
    body_md:
      'Pass starlight through a prism and it fans out into a rainbow. Each dark line in that rainbow is a fingerprint of an element.',
  },
  {
    id: 'c2000000-0000-4000-8000-000000000003',
    question_id: 'b2000000-0000-4000-8000-000000000002',
    sort_order: 2,
    title: 'The Colors',
    body_md:
      'The band itself has a one-word name. It starts with the same letter as the instrument that splits it.',
  },
  {
    id: 'c2000000-0000-4000-8000-000000000004',
    question_id: 'b2000000-0000-4000-8000-000000000003',
    sort_order: 1,
    title: 'The Rest Stop',
    body_md:
      'Nothing to answer here. Take a breath, read the sky, and press Continue. The next hop is waiting.',
  },
  {
    id: 'c2000000-0000-4000-8000-000000000005',
    question_id: 'b2000000-0000-4000-8000-000000000004',
    sort_order: 1,
    title: 'Overhead',
    body_md:
      'Look straight up. The point directly above you has a name borrowed from Arabic astronomy.',
  },
  {
    id: 'c3000000-0000-4000-8000-000000000001',
    question_id: S3_MAIN_IDS[1],
    sort_order: 1,
    title: 'A Hunter in the Sky',
    body_md:
      'Solve each stop in order. The map draws a line from one solved point to the next; when the shape is complete, name it.',
  },
  {
    id: 'c3000000-0000-4000-8000-000000000002',
    question_id: S3_MAIN_IDS[2],
    sort_order: 1,
    title: 'A Queen in the Sky',
    body_md:
      'Her chair is a zigzag of five bright stars. Follow the stops in order and watch the shape appear.',
  },
  {
    id: 'c3000000-0000-4000-8000-000000000003',
    question_id: S3_MAIN_IDS[3],
    sort_order: 1,
    title: 'A Swan in the Sky',
    body_md:
      'A long neck, wide wings, and a tail star that is really two stars. Trace the stops to find the swan.',
  },
]

/** `media` rows: the seed ships no images, so the list is empty by design. */
export const MOCK_MEDIA = []

/**
 * Per-team starting state, mirroring `supabase/seed-demo.sql`:
 * - andromeda: section 1 complete, section 2 unlocked, hop 1 solved.
 * - cassiopeia: section 1 in progress, one answer pending review.
 */
export const MOCK_TEAM_SEEDS = {
  'demo-team-andromeda': {
    unlocks: [
      { section_id: S1, unlocked_at: '2026-12-09T17:00:00.000Z' },
      { section_id: S2, unlocked_at: '2026-12-09T19:30:00.000Z' },
    ],
    progress: [
      ['b1000000-0000-4000-8000-000000000001', { status: 'solved', attempts_used: 2, points_awarded: 100, solved_at: '2026-12-09T17:10:00.000Z' }],
      ['b1000000-0000-4000-8000-000000000002', { status: 'solved', attempts_used: 1, pointing_status: 'approved', points_awarded: 125, solved_at: '2026-12-09T18:10:00.000Z' }],
      ['b1000000-0000-4000-8000-000000000003', { status: 'solved', attempts_used: 2, points_awarded: 100, solved_at: '2026-12-09T18:40:00.000Z' }],
      ['b2000000-0000-4000-8000-000000000001', { status: 'solved', attempts_used: 1, points_awarded: 50, solved_at: '2026-12-09T20:00:00.000Z' }],
      ['b2000000-0000-4000-8000-000000000002', { status: 'available', attempts_used: 1 }],
    ],
    submissions: [
      {
        id: 'e1000000-0000-4000-8000-000000000001',
        question_id: 'b1000000-0000-4000-8000-000000000001',
        kind: 'answer',
        answer_text: '7',
        normalized_answer: '7',
        status: 'rejected',
        review_note: 'Close - the answer is a number of minutes.',
        check_source: 'admin',
        created_at: '2026-12-09T17:05:00.000Z',
      },
      {
        id: 'e1000000-0000-4000-8000-000000000002',
        question_id: 'b1000000-0000-4000-8000-000000000001',
        kind: 'answer',
        answer_text: '8 minutes',
        normalized_answer: '8 minutes',
        status: 'approved',
        review_note: null,
        check_source: 'admin',
        created_at: '2026-12-09T17:10:00.000Z',
      },
      {
        id: 'e1000000-0000-4000-8000-000000000003',
        question_id: 'b1000000-0000-4000-8000-000000000002',
        kind: 'pointing',
        answer_text: null,
        normalized_answer: null,
        status: 'approved',
        review_note: null,
        check_source: 'admin',
        created_at: '2026-12-09T18:12:00.000Z',
      },
    ],
  },
  'demo-team-cassiopeia': {
    unlocks: [{ section_id: S1, unlocked_at: '2026-12-09T18:30:00.000Z' }],
    progress: [
      ['b1000000-0000-4000-8000-000000000001', { status: 'solved', attempts_used: 1, points_awarded: 100, solved_at: '2026-12-09T18:45:00.000Z' }],
      ['b1000000-0000-4000-8000-000000000002', { status: 'available', attempts_used: 1 }],
      ['b1000000-0000-4000-8000-000000000003', { status: 'available', attempts_used: 0 }],
    ],
    submissions: [
      {
        id: 'e2000000-0000-4000-8000-000000000001',
        question_id: 'b1000000-0000-4000-8000-000000000002',
        kind: 'answer',
        answer_text: 'the observatory',
        normalized_answer: 'the observatory',
        status: 'pending',
        review_note: null,
        check_source: 'admin',
        created_at: '2026-12-09T19:00:00.000Z',
      },
    ],
  },
}
