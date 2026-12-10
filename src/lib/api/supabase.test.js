import { beforeEach, describe, expect, it, vi } from 'vitest'

const { client, unsubscribe } = vi.hoisted(() => ({
  client: {
    auth: {
      signInWithPassword: vi.fn(),
      signOut: vi.fn(),
      getSession: vi.fn(),
      setSession: vi.fn(),
      onAuthStateChange: vi.fn(),
    },
    functions: { invoke: vi.fn() },
    rpc: vi.fn(),
    from: vi.fn(),
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
  unsubscribe: vi.fn(),
}))

vi.mock('../supabase.js', () => ({
  getSupabaseClient: () => client,
  isSupabaseConfigured: () => true,
}))

import {
  ADMIN_ERRORS,
  AUTH_ERRORS,
  GAME_CONFIG_KEYS,
  GAME_ERRORS,
  JOIN_CODE_MIN_LENGTH,
  historyDateBound,
  mapContentError,
  mediaFileExtension,
  mediaStoragePath,
  mediaToDbRow,
  normalizeAcceptedAnswerRow,
  normalizeAdminActionRow,
  normalizeAdminSession,
  normalizeGameConfigRows,
  normalizeMediaRow,
  normalizeQuestionRow,
  normalizeSectionRow,
  normalizeSession,
  normalizeStoryPageRow,
  questionToDbRow,
  sectionToDbRow,
  storyPageToDbRow,
  supabaseAdmin,
  supabaseAuth,
  supabaseGame,
  supabaseRealtime,
  toSyntheticEmail,
  validateConfigValue,
} from './supabase.js'
import { TEAM_REALTIME_STATUS } from './realtime.js'

const rawSession = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  user: {
    id: 'user-1',
    email: 'demo-andromeda@hth2027.example',
    user_metadata: { username: 'demo-andromeda', display_name: 'Team Andromeda' },
  },
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('synthetic email', () => {
  it('maps a username to the hidden email domain', () => {
    expect(toSyntheticEmail(' Demo-Andromeda ')).toBe('demo-andromeda@hth2027.example')
    expect(toSyntheticEmail(undefined)).toBe('@hth2027.example')
  })
})

describe('normalizeSession', () => {
  it('keeps identity from metadata and falls back to the email handle', () => {
    expect(normalizeSession(rawSession)).toEqual({
      user: {
        id: 'user-1',
        username: 'demo-andromeda',
        displayName: 'Team Andromeda',
        email: 'demo-andromeda@hth2027.example',
      },
    })

    expect(
      normalizeSession({
        user: { id: 'u2', email: 'plain@hth2027.example', user_metadata: {} },
      }),
    ).toMatchObject({ user: { username: 'plain', displayName: 'plain' } })
  })

  it('returns null without a user', () => {
    expect(normalizeSession(null)).toBeNull()
    expect(normalizeSession({ access_token: 'x' })).toBeNull()
  })
})

describe('supabase auth adapter', () => {
  it('logs in with the synthetic email and returns the normalized session', async () => {
    client.auth.signInWithPassword.mockResolvedValue({ data: { session: rawSession }, error: null })

    const session = await supabaseAuth.login({ username: ' Demo-Andromeda ', password: 'pw' })

    expect(client.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'demo-andromeda@hth2027.example',
      password: 'pw',
    })
    expect(session.user.displayName).toBe('Team Andromeda')
  })

  it('hides Supabase login errors behind generic copy', async () => {
    client.auth.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: 'Invalid login credentials' },
    })

    await expect(
      supabaseAuth.login({ username: 'demo-andromeda', password: 'bad' }),
    ).rejects.toThrow(AUTH_ERRORS.login)
  })

  it('registers through the Edge Function and restores the returned session', async () => {
    client.functions.invoke.mockResolvedValue({ data: { session: rawSession }, error: null })
    client.auth.setSession.mockResolvedValue({ data: { session: rawSession }, error: null })

    const session = await supabaseAuth.register({
      joinCode: ' HTH2027 ',
      teamName: ' Team Andromeda ',
      username: ' Demo-Andromeda ',
      password: 'password-1',
    })

    expect(client.functions.invoke).toHaveBeenCalledWith('register-team', {
      body: {
        join_code: 'HTH2027',
        username: 'demo-andromeda',
        display_name: 'Team Andromeda',
        password: 'password-1',
      },
    })
    expect(client.auth.setSession).toHaveBeenCalledWith({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
    })
    expect(session.user.username).toBe('demo-andromeda')
  })

  it('turns a failed registration into the generic message', async () => {
    client.functions.invoke.mockResolvedValue({
      data: { error: 'Registration failed. Check your details and try again.' },
      error: null,
    })

    await expect(
      supabaseAuth.register({
        joinCode: 'WRONG',
        teamName: 'Team X',
        username: 'team-x',
        password: 'password-1',
      }),
    ).rejects.toThrow(AUTH_ERRORS.register)
    expect(client.auth.setSession).not.toHaveBeenCalled()
  })

  it('logs out and reads the persisted session', async () => {
    client.auth.signOut.mockResolvedValue({ error: null })
    await supabaseAuth.logout()
    expect(client.auth.signOut).toHaveBeenCalledOnce()

    client.auth.getSession.mockResolvedValue({ data: { session: rawSession }, error: null })
    await expect(supabaseAuth.getSession()).resolves.toMatchObject({
      user: { username: 'demo-andromeda' },
    })

    client.auth.getSession.mockResolvedValue({ data: { session: null }, error: null })
    await expect(supabaseAuth.getSession()).resolves.toBeNull()
  })

  it('subscribes to auth changes, defers the listener and unsubscribes', async () => {
    let authCallback
    client.auth.onAuthStateChange.mockImplementation((callback) => {
      authCallback = callback
      return { data: { subscription: { unsubscribe } } }
    })
    const listener = vi.fn()

    const off = supabaseAuth.onChange(listener)
    expect(client.auth.onAuthStateChange).toHaveBeenCalledOnce()

    authCallback('SIGNED_IN', rawSession)
    // Deferred out of the supabase-js callback to avoid an auth deadlock.
    expect(listener).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ user: expect.objectContaining({ displayName: 'Team Andromeda' }) }),
      'SIGNED_IN',
    )

    off()
    expect(unsubscribe).toHaveBeenCalledOnce()
    authCallback('SIGNED_OUT', null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('supabase game adapter', () => {
  it('calls the T06 read RPCs with the documented arguments', async () => {
    client.rpc.mockResolvedValue({ data: { team: { username: 'demo' } }, error: null })
    await expect(supabaseGame.getTeamState()).resolves.toEqual({ team: { username: 'demo' } })
    expect(client.rpc).toHaveBeenCalledWith('get_team_state', undefined)

    client.rpc.mockResolvedValue({ data: { section: { id: 's1' } }, error: null })
    await expect(supabaseGame.getSectionContent('s1')).resolves.toEqual({ section: { id: 's1' } })
    expect(client.rpc).toHaveBeenCalledWith('get_section_content', { p_section_id: 's1' })
  })

  it('calls the heartbeat RPC (void) and maps errors generically', async () => {
    client.rpc.mockResolvedValue({ data: null, error: null })
    await expect(supabaseGame.heartbeat()).resolves.toBeNull()
    expect(client.rpc).toHaveBeenCalledWith('heartbeat', undefined)

    client.rpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } })
    await expect(supabaseGame.heartbeat()).rejects.toThrow(GAME_ERRORS.teamState)
  })

  it('turns RPC errors into generic copy', async () => {
    client.rpc.mockResolvedValue({
      data: null,
      error: { message: 'permission denied for function get_team_state' },
    })
    await expect(supabaseGame.getTeamState()).rejects.toThrow(GAME_ERRORS.teamState)
    await expect(supabaseGame.getSectionContent('s1')).rejects.toThrow(
      GAME_ERRORS.sectionContent,
    )
  })

  it('maps the answer engine methods to the T08 RPCs and returns their result shape', async () => {
    // The SQL contract (supabase/README.md 8); the mock adapter must return
    // identical shapes for the same rules.
    const pending = {
      result: 'pending',
      attempts_left: 0,
      points_awarded: 0,
      message: 'Your answer is waiting for an organizer to verify it.',
      review_note: null,
    }
    const solved = {
      result: 'solved',
      attempts_left: 1,
      points_awarded: 50,
      message: 'Correct!',
      review_note: null,
    }
    const pointing = {
      result: 'pending',
      attempts_left: null,
      points_awarded: 0,
      message: 'Pointing check requested. An organizer will review it.',
      review_note: null,
    }

    client.rpc.mockResolvedValueOnce({ data: pending, error: null })
    await expect(supabaseGame.submitAnswer('q-1', 'the moon')).resolves.toEqual(pending)
    expect(client.rpc).toHaveBeenLastCalledWith('submit_answer', {
      p_question_id: 'q-1',
      p_answer: 'the moon',
    })

    client.rpc.mockResolvedValueOnce({ data: solved, error: null })
    await expect(supabaseGame.completeStoryHop('q-2')).resolves.toEqual(solved)
    expect(client.rpc).toHaveBeenLastCalledWith('complete_story_hop', { p_question_id: 'q-2' })

    client.rpc.mockResolvedValueOnce({ data: pointing, error: null })
    await expect(supabaseGame.requestPointing('q-3')).resolves.toEqual(pointing)
    expect(client.rpc).toHaveBeenLastCalledWith('request_pointing', { p_question_id: 'q-3' })
  })

  it('uses generic copy for answer-engine RPC failures', async () => {
    client.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(supabaseGame.submitAnswer('q-1', 'x')).rejects.toThrow(GAME_ERRORS.submitAnswer)
    await expect(supabaseGame.completeStoryHop('q-2')).rejects.toThrow(GAME_ERRORS.completeHop)
    await expect(supabaseGame.requestPointing('q-3')).rejects.toThrow(
      GAME_ERRORS.requestPointing,
    )
  })
})

describe('supabase admin adapter', () => {
  const adminSession = {
    access_token: 'admin-access',
    refresh_token: 'admin-refresh',
    user: {
      id: 'admin-1',
      email: 'admin@hth2027.example',
      app_metadata: { is_admin: true },
      user_metadata: {},
    },
  }

  it('exchanges the access key through the Edge Function and restores the session', async () => {
    client.functions.invoke.mockResolvedValue({ data: { session: adminSession }, error: null })
    client.auth.setSession.mockResolvedValue({ data: { session: adminSession }, error: null })

    const session = await supabaseAdmin.login({ accessKey: 'committee-key' })

    expect(client.functions.invoke).toHaveBeenCalledWith('admin-login', {
      body: { access_key: 'committee-key' },
    })
    expect(client.auth.setSession).toHaveBeenCalledWith({
      access_token: 'admin-access',
      refresh_token: 'admin-refresh',
    })
    expect(session.user.isAdmin).toBe(true)
  })

  it('hides a rejected key behind the generic message', async () => {
    client.functions.invoke.mockResolvedValue({
      data: { error: 'Admin sign-in failed. Check your access key and try again.' },
      error: null,
    })

    await expect(supabaseAdmin.login({ accessKey: 'wrong' })).rejects.toThrow(
      ADMIN_ERRORS.login,
    )
    expect(client.auth.setSession).not.toHaveBeenCalled()
  })

  it('only treats a session with the admin claim as signed in', async () => {
    expect(normalizeAdminSession(rawSession)).toBeNull()
    expect(normalizeAdminSession(adminSession)?.user.isAdmin).toBe(true)

    client.auth.getSession.mockResolvedValue({ data: { session: rawSession }, error: null })
    await expect(supabaseAdmin.getSession()).resolves.toBeNull()

    client.auth.getSession.mockResolvedValue({ data: { session: adminSession }, error: null })
    await expect(supabaseAdmin.getSession()).resolves.toMatchObject({
      user: { isAdmin: true },
    })
  })

  it('reads the overview aggregate view', async () => {
    const single = vi.fn().mockResolvedValue({
      data: { team_count: 2, total_solves: 5, pending_count: 1, active_teams: 1 },
      error: null,
    })
    const select = vi.fn(() => ({ single }))
    client.from.mockReturnValue({ select })

    await expect(supabaseAdmin.getOverview()).resolves.toEqual({
      team_count: 2,
      total_solves: 5,
      pending_count: 1,
      active_teams: 1,
    })
    expect(client.from).toHaveBeenCalledWith('admin_overview_view')
    expect(select).toHaveBeenCalledWith(
      'team_count, total_solves, pending_count, active_teams',
    )
  })

  it('turns overview errors into generic copy', async () => {
    const single = vi.fn().mockResolvedValue({ data: null, error: { message: 'denied' } })
    client.from.mockReturnValue({ select: vi.fn(() => ({ single })) })

    await expect(supabaseAdmin.getOverview()).rejects.toThrow(ADMIN_ERRORS.overview)
  })

  it('reads the pending feed view oldest first', async () => {
    const order = vi.fn().mockResolvedValue({
      data: [
        {
          submission_id: 'sub-1',
          team_id: 'team-1',
          display_name: 'Team Andromeda',
          question_id: 'q-1',
          question_title: 'The Long Exposure',
          kind: 'answer',
          answer_text: null,
          check_source: null,
          created_at: '2026-12-10T10:00:00.000Z',
        },
      ],
      error: null,
    })
    const select = vi.fn(() => ({ order }))
    client.from.mockReturnValue({ select })

    const rows = await supabaseAdmin.listPendingSubmissions()

    expect(client.from).toHaveBeenCalledWith('pending_submissions_view')
    expect(select).toHaveBeenCalledWith(expect.stringContaining('submission_id'))
    expect(order).toHaveBeenCalledWith('created_at', { ascending: true })
    expect(rows[0]).toMatchObject({
      submission_id: 'sub-1',
      display_name: 'Team Andromeda',
      answer_text: null,
      check_source: 'admin',
    })
  })

  it('reviews a submission through the admin RPC with the note', async () => {
    const payload = { result: 'rejected', points_awarded: 0, message: 'Pointing rejected.' }
    client.rpc.mockResolvedValue({ data: payload, error: null })

    await expect(
      supabaseAdmin.reviewSubmission('sub-1', { decision: 'reject', note: 'Check the units.' }),
    ).resolves.toEqual(payload)
    expect(client.rpc).toHaveBeenCalledWith('admin_review_submission', {
      p_submission_id: 'sub-1',
      p_decision: 'reject',
      p_note: 'Check the units.',
    })
  })

  it('turns feed and review errors into generic copy', async () => {
    const order = vi.fn().mockResolvedValue({ data: null, error: { message: 'denied' } })
    client.from.mockReturnValue({ select: vi.fn(() => ({ order })) })

    await expect(supabaseAdmin.listPendingSubmissions()).rejects.toThrow(ADMIN_ERRORS.feed)

    client.rpc.mockResolvedValue({ data: null, error: { message: 'admin only' } })
    await expect(
      supabaseAdmin.reviewSubmission('sub-1', { decision: 'approve' }),
    ).rejects.toThrow(ADMIN_ERRORS.review)
  })
})

describe('supabase realtime adapter', () => {
  function fakeChannel() {
    const channel = { on: vi.fn(), subscribe: vi.fn() }
    channel.on.mockReturnValue(channel)
    channel.subscribe.mockImplementation((callback) => {
      channel.status = callback
      return channel
    })
    return channel
  }

  it('opens one team channel with the four bindings and removes it on unsubscribe', () => {
    const channel = fakeChannel()
    client.channel.mockReturnValue(channel)
    const onEvent = vi.fn()
    const onStatus = vi.fn()

    const off = supabaseRealtime.subscribeTeam('team-1', { onEvent, onStatus })

    expect(client.channel).toHaveBeenCalledWith('team:team-1')
    expect(channel.on).toHaveBeenCalledTimes(4)
    expect(
      channel.on.mock.calls.map(([kind, config]) => [
        kind,
        config.table,
        config.event,
        config.filter,
      ]),
    ).toEqual([
      ['postgres_changes', 'section_unlocks', 'INSERT', 'team_id=eq.team-1'],
      ['postgres_changes', 'progress', 'UPDATE', 'team_id=eq.team-1'],
      ['postgres_changes', 'submissions', 'UPDATE', 'team_id=eq.team-1'],
      ['postgres_changes', 'teams', 'UPDATE', 'id=eq.team-1'],
    ])
    expect(channel.on.mock.calls[0][1].schema).toBe('public')

    channel.status('SUBSCRIBED')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.connected)
    channel.status('CHANNEL_ERROR')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.error)
    channel.status('TIMED_OUT')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.error)
    channel.status('CLOSED')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)

    channel.on.mock.calls[0][2]({
      table: 'section_unlocks',
      eventType: 'INSERT',
      new: { section_id: 's2' },
    })
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'section_unlock', row: { section_id: 's2' } }),
    )

    off()
    expect(client.removeChannel).toHaveBeenCalledWith(channel)

    // Late payloads and status callbacks from a removed channel are ignored.
    channel.on.mock.calls[0][2]({
      table: 'section_unlocks',
      eventType: 'INSERT',
      new: { section_id: 's3' },
    })
    channel.status('SUBSCRIBED')
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)
  })

  it('opens the admin overview channel unfiltered with * bindings', () => {
    const channel = fakeChannel()
    client.channel.mockReturnValue(channel)
    const onEvent = vi.fn()
    const onStatus = vi.fn()

    const off = supabaseRealtime.subscribeAdmin('admin:overview', { onEvent, onStatus })

    expect(client.channel).toHaveBeenCalledWith('admin:overview')
    expect(
      channel.on.mock.calls.map(([kind, config]) => [
        kind,
        config.table,
        config.event,
        config.filter,
        config.schema,
      ]),
    ).toEqual([
      ['postgres_changes', 'teams', '*', undefined, 'public'],
      ['postgres_changes', 'progress', '*', undefined, 'public'],
      ['postgres_changes', 'submissions', '*', undefined, 'public'],
      ['postgres_changes', 'section_unlocks', '*', undefined, 'public'],
    ])
    // Unfiltered bindings omit the filter key entirely.
    expect(channel.on.mock.calls.every(([, config]) => !('filter' in config))).toBe(true)

    channel.status('SUBSCRIBED')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.connected)
    channel.status('CHANNEL_ERROR')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.error)
    channel.status('TIMED_OUT')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.error)
    channel.status('CLOSED')
    expect(onStatus).toHaveBeenLastCalledWith(TEAM_REALTIME_STATUS.unavailable)

    channel.on.mock.calls[2][2]({
      table: 'submissions',
      eventType: 'UPDATE',
      new: { id: 'sub-1', status: 'approved' },
    })
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'submission', eventType: 'UPDATE' }),
    )

    off()
    off()
    expect(client.removeChannel).toHaveBeenCalledTimes(1)
    expect(client.removeChannel).toHaveBeenCalledWith(channel)
  })

  it('opens the admin feed channel with submissions INSERT/UPDATE bindings', () => {
    const channel = fakeChannel()
    client.channel.mockReturnValue(channel)

    const off = supabaseRealtime.subscribeAdmin('admin:feed', {})

    expect(client.channel).toHaveBeenCalledWith('admin:feed')
    expect(
      channel.on.mock.calls.map(([, config]) => [config.table, config.event, config.filter]),
    ).toEqual([
      ['submissions', 'INSERT', undefined],
      ['submissions', 'UPDATE', undefined],
    ])
    off()
    expect(client.removeChannel).toHaveBeenCalledWith(channel)
  })

  it('opens a filtered admin team channel and ignores late payloads after unsubscribe', () => {
    const channel = fakeChannel()
    client.channel.mockReturnValue(channel)
    const onEvent = vi.fn()
    const onStatus = vi.fn()

    const off = supabaseRealtime.subscribeAdmin('admin:team:team-1', { onEvent, onStatus })

    expect(client.channel).toHaveBeenCalledWith('admin:team:team-1')
    expect(
      channel.on.mock.calls.map(([, config]) => [config.table, config.event, config.filter]),
    ).toEqual([
      ['progress', '*', 'team_id=eq.team-1'],
      ['section_unlocks', '*', 'team_id=eq.team-1'],
      ['submissions', '*', 'team_id=eq.team-1'],
      ['teams', '*', 'id=eq.team-1'],
    ])

    channel.on.mock.calls[0][2]({
      table: 'progress',
      eventType: 'UPDATE',
      new: { team_id: 'team-1', status: 'solved' },
    })
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'progress' }))

    off()
    channel.on.mock.calls[0][2]({
      table: 'progress',
      eventType: 'UPDATE',
      new: { team_id: 'team-1', status: 'available' },
    })
    channel.status('SUBSCRIBED')
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onStatus).not.toHaveBeenCalledWith(TEAM_REALTIME_STATUS.connected)
  })

  it('reports unavailable without opening a channel for unknown admin channels', () => {
    const onStatus = vi.fn()
    const off = supabaseRealtime.subscribeAdmin('admin:bogus', { onStatus })
    expect(client.channel).not.toHaveBeenCalled()
    expect(onStatus).toHaveBeenCalledWith(TEAM_REALTIME_STATUS.unavailable)
    expect(() => off()).not.toThrow()
  })
})

describe('supabase admin team progress (RF16)', () => {
  function query(result) {
    const builder = {}
    builder.select = vi.fn(() => builder)
    builder.eq = vi.fn(() => builder)
    builder.order = vi.fn(() => Promise.resolve(result))
    builder.maybeSingle = vi.fn(() => Promise.resolve(result))
    builder.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
    return builder
  }

  function serve(tables) {
    const builders = Object.fromEntries(
      Object.entries(tables).map(([table, result]) => [table, query(result)]),
    )
    client.from.mockImplementation((table) => builders[table])
    return builders
  }

  const TEAM_ROW = {
    id: 'team-1',
    username: 'demo-andromeda',
    display_name: 'Team Andromeda',
    is_active: true,
    last_seen_at: new Date(Date.now() - 2 * 60_000).toISOString(),
    created_at: '2026-12-01T10:00:00.000Z',
  }

  it('lists roster rows from team_progress_view, ordered by name, with numeric counts and session state', async () => {
    const builders = serve({
      team_progress_view: {
        data: [
          {
            team_id: 'team-1',
            username: 'demo-andromeda',
            display_name: 'Team Andromeda',
            current_section: 'The Wiki Hop',
            solved_count: '4',
            attempts_used: '7',
            total_points: '375',
            last_seen_at: new Date(Date.now() - 2 * 60_000).toISOString(),
          },
          {
            team_id: 'team-2',
            username: 'demo-cassiopeia',
            display_name: 'Team Cassiopeia',
            current_section: 'Time, Place, Object',
            solved_count: '1',
            attempts_used: '2',
            total_points: '100',
            last_seen_at: new Date(Date.now() - 48 * 60 * 60_000).toISOString(),
          },
        ],
        error: null,
      },
    })

    const rows = await supabaseAdmin.listTeams()

    expect(client.from).toHaveBeenCalledWith('team_progress_view')
    expect(builders.team_progress_view.select).toHaveBeenCalledWith(
      expect.stringContaining('team_id'),
    )
    expect(builders.team_progress_view.order).toHaveBeenCalledWith('display_name', {
      ascending: true,
    })
    expect(rows[0]).toMatchObject({
      team_id: 'team-1',
      current_section: 'The Wiki Hop',
      solved_count: 4,
      attempts_used: 7,
      total_points: 375,
      session_state: 'active',
    })
    // Two days unseen derives offline (the browser cannot read auth.sessions).
    expect(rows[1]).toMatchObject({ session_state: 'offline' })
  })

  it('turns roster errors into generic copy', async () => {
    serve({ team_progress_view: { data: null, error: { message: 'denied' } } })
    await expect(supabaseAdmin.listTeams()).rejects.toThrow(ADMIN_ERRORS.teams)
  })

  it('composes the detail from teams, the views, sections, unlocks and progress', async () => {
    serve({
      teams: { data: TEAM_ROW, error: null },
      team_progress_view: {
        data: {
          team_id: 'team-1',
          username: 'demo-andromeda',
          display_name: 'Team Andromeda',
          current_section: 'The Wiki Hop',
          solved_count: '1',
          attempts_used: '3',
          total_points: '100',
          last_seen_at: TEAM_ROW.last_seen_at,
        },
        error: null,
      },
      team_scores: {
        data: { team_id: 'team-1', display_name: 'Team Andromeda', solved_count: 2, total_points: 150 },
        error: null,
      },
      sections: {
        data: [
          { id: 's1', slug: 'one', title: 'Section One', sort_order: 1, is_active: true },
          { id: 's2', slug: 'two', title: 'Section Two', sort_order: 2, is_active: true },
          { id: 's3', slug: 'three', title: 'Section Three', sort_order: 3, is_active: false },
        ],
        error: null,
      },
      section_unlocks: {
        data: [{ section_id: 's1', unlocked_at: '2026-12-09T18:30:00.000Z' }],
        error: null,
      },
      progress: {
        data: [
          {
            question_id: 'q-1',
            status: 'solved',
            attempts_used: 1,
            points_awarded: 100,
            pointing_status: 'approved',
            solved_at: '2026-12-09T18:45:00.000Z',
            questions: {
              title: 'The Long Exposure',
              section_id: 's1',
              sort_order: 1,
              max_attempts: 2,
              points: 100,
            },
          },
          {
            question_id: 'q-2',
            status: 'available',
            attempts_used: 1,
            points_awarded: 0,
            pointing_status: 'none',
            solved_at: null,
            questions: {
              title: 'The Quiet Room',
              section_id: 's1',
              sort_order: 2,
              max_attempts: 2,
              points: 100,
            },
          },
        ],
        error: null,
      },
      submissions: {
        data: [{ question_id: 'q-2', kind: 'answer', status: 'pending' }],
        error: null,
      },
    })

    const detail = await supabaseAdmin.getTeam('team-1')

    expect(detail.team).toMatchObject({
      id: 'team-1',
      username: 'demo-andromeda',
      display_name: 'Team Andromeda',
      is_active: true,
      session_state: 'active',
    })
    expect(detail.progress).toMatchObject({
      current_section: 'The Wiki Hop',
      // team_scores wins over the view when both are readable.
      solved_count: 2,
      attempts_used: 3,
      total_points: 150,
      session_state: 'active',
    })
    // Only active sections are offered, with their unlock state.
    expect(detail.sections.map((s) => [s.title, s.unlocked])).toEqual([
      ['Section One', true],
      ['Section Two', false],
    ])
    expect(detail.questions[0]).toMatchObject({
      question_id: 'q-1',
      title: 'The Long Exposure',
      section_title: 'Section One',
      status: 'solved',
      pending: false,
      attempts_used: 1,
      max_attempts: 2,
      points_awarded: 100,
      pointing_status: 'approved',
      solved_at: '2026-12-09T18:45:00.000Z',
    })
    expect(detail.questions[1]).toMatchObject({
      question_id: 'q-2',
      status: 'available',
      pending: true,
    })
  })

  it('rejects an unknown team and read errors generically', async () => {
    serve({
      teams: { data: null, error: null },
      team_progress_view: { data: null, error: null },
      team_scores: { data: null, error: null },
      sections: { data: [], error: null },
      section_unlocks: { data: [], error: null },
      progress: { data: [], error: null },
      submissions: { data: [], error: null },
    })
    await expect(supabaseAdmin.getTeam('missing')).rejects.toThrow(ADMIN_ERRORS.team)
    await expect(supabaseAdmin.getTeam('')).rejects.toThrow(ADMIN_ERRORS.team)

    serve({
      teams: { data: TEAM_ROW, error: null },
      team_progress_view: { data: null, error: null },
      team_scores: { data: null, error: null },
      sections: { data: [], error: { message: 'boom' } },
      section_unlocks: { data: [], error: null },
      progress: { data: [], error: null },
      submissions: { data: [], error: null },
    })
    await expect(supabaseAdmin.getTeam('team-1')).rejects.toThrow(ADMIN_ERRORS.team)
  })

  it('calls the T13 override RPCs with the documented arguments', async () => {
    client.rpc.mockResolvedValue({ data: null, error: null })

    await expect(supabaseAdmin.setSectionUnlock('team-1', 's2', true)).resolves.toEqual({
      ok: true,
    })
    expect(client.rpc).toHaveBeenLastCalledWith('admin_set_section_unlock', {
      p_team_id: 'team-1',
      p_section_id: 's2',
      p_unlocked: true,
    })

    await expect(supabaseAdmin.resetQuestion('team-1', 'q-2')).resolves.toEqual({ ok: true })
    expect(client.rpc).toHaveBeenLastCalledWith('admin_reset_question', {
      p_team_id: 'team-1',
      p_question_id: 'q-2',
    })
  })

  it('turns override RPC errors into generic copy', async () => {
    client.rpc.mockResolvedValue({ data: null, error: { message: 'admin only' } })
    await expect(supabaseAdmin.setSectionUnlock('team-1', 's2', false)).rejects.toThrow(
      ADMIN_ERRORS.section,
    )
    await expect(supabaseAdmin.resetQuestion('team-1', 'q-2')).rejects.toThrow(
      ADMIN_ERRORS.resetQuestion,
    )
  })

  it('resets credentials through the admin-team-reset Edge Function (object form)', async () => {
    client.functions.invoke.mockResolvedValue({ data: { ok: true }, error: null })

    await expect(
      supabaseAdmin.resetTeamCredentials({
        teamId: 'team-1',
        newPassword: 'brand-new-pass-9',
        revokeSessions: true,
      }),
    ).resolves.toEqual({ ok: true, password_reset: true, sessions_revoked: true })

    expect(client.functions.invoke).toHaveBeenCalledWith('admin-team-reset', {
      body: { team_id: 'team-1', revoke_sessions: true, new_password: 'brand-new-pass-9' },
    })

    // Revoke-only omits the password entirely and never returns it.
    const revoked = await supabaseAdmin.resetTeamCredentials({
      teamId: 'team-1',
      revokeSessions: true,
    })
    expect(revoked).toEqual({ ok: true, password_reset: false, sessions_revoked: true })
    expect(client.functions.invoke).toHaveBeenLastCalledWith('admin-team-reset', {
      body: { team_id: 'team-1', revoke_sessions: true },
    })
    expect(JSON.stringify(revoked)).not.toContain('brand-new-pass-9')

    // Positional prior-art form routes to the same Edge Function call.
    await supabaseAdmin.resetTeamAccess('team-1', { revokeSessions: true })
    expect(client.functions.invoke).toHaveBeenLastCalledWith('admin-team-reset', {
      body: { team_id: 'team-1', revoke_sessions: true },
    })
    await supabaseAdmin.resetTeamCredentials('team-1', { revokeSessions: true })
    expect(client.functions.invoke).toHaveBeenLastCalledWith('admin-team-reset', {
      body: { team_id: 'team-1', revoke_sessions: true },
    })
  })

  it('hides Edge Function failures behind generic copy', async () => {
    client.functions.invoke.mockResolvedValue({ data: null, error: { message: 'denied' } })
    await expect(
      supabaseAdmin.resetTeamCredentials({ teamId: 'team-1', revokeSessions: true }),
    ).rejects.toThrow(ADMIN_ERRORS.teamReset)

    client.functions.invoke.mockResolvedValue({ data: { error: 'Invalid request.' }, error: null })
    await expect(
      supabaseAdmin.resetTeamCredentials({ teamId: 'team-1', newPassword: 'short' }),
    ).rejects.toThrow(ADMIN_ERRORS.teamReset)
  })
})

describe('supabase admin history (RF17)', () => {
  function historyBuilder(result) {
    const builder = {}
    builder.select = vi.fn(() => builder)
    builder.eq = vi.fn(() => builder)
    builder.like = vi.fn(() => builder)
    builder.gte = vi.fn(() => builder)
    builder.lte = vi.fn(() => builder)
    builder.order = vi.fn(() => builder)
    builder.range = vi.fn(() => Promise.resolve(result))
    return builder
  }

  const HISTORY_ROWS = [
    {
      id: 'hist-2',
      admin_id: 'admin-1',
      action: 'team_reset',
      target_type: 'team',
      target_id: 'team-1',
      details: { password_reset: true, sessions_revoked: false },
      created_at: '2026-12-10T11:00:00.000Z',
    },
    {
      id: 'hist-1',
      admin_id: 'admin-1',
      action: 'review_submission',
      target_type: 'submission',
      target_id: 'sub-1',
      details: null,
      created_at: '2026-12-10T10:00:00.000Z',
    },
  ]

  it('reads admin_actions newest first with eq/range predicates and normalizes rows', async () => {
    const builder = historyBuilder({ data: HISTORY_ROWS, error: null })
    client.from.mockReturnValue(builder)

    const rows = await supabaseAdmin.listHistory({
      limit: 10,
      offset: 20,
      action: 'review_submission',
      adminId: 'admin-1',
      from: '2026-12-01',
      to: '2026-12-10',
    })

    expect(client.from).toHaveBeenCalledWith('admin_actions')
    expect(builder.select).toHaveBeenCalledWith(expect.stringContaining('admin_id'))
    expect(builder.eq).toHaveBeenCalledWith('action', 'review_submission')
    expect(builder.eq).toHaveBeenCalledWith('admin_id', 'admin-1')
    expect(builder.gte).toHaveBeenCalledWith('created_at', '2026-12-01T00:00:00.000Z')
    expect(builder.lte).toHaveBeenCalledWith('created_at', '2026-12-10T23:59:59.999Z')
    expect(builder.order).toHaveBeenCalledWith('created_at', { ascending: false })
    expect(builder.range).toHaveBeenLastCalledWith(20, 29)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      id: 'hist-2',
      action: 'team_reset',
      details: { password_reset: true, sessions_revoked: false },
    })
    // A null details payload normalizes to {} rather than leaking through.
    expect(rows[1].details).toEqual({})
  })

  it('maps actionPrefix to a like filter and defaults to the first page of 25', async () => {
    const builder = historyBuilder({ data: [], error: null })
    client.from.mockReturnValue(builder)

    await supabaseAdmin.listHistory({ actionPrefix: 'create_' })

    expect(builder.like).toHaveBeenCalledWith('action', 'create_%')
    expect(builder.eq).not.toHaveBeenCalled()
    expect(builder.range).toHaveBeenCalledWith(0, 24)
  })

  it('passes full timestamp bounds through unchanged', async () => {
    const builder = historyBuilder({ data: [], error: null })
    client.from.mockReturnValue(builder)

    await supabaseAdmin.listHistory({
      from: '2026-12-01T12:30:00.000Z',
      to: '2026-12-10T18:45:00.000Z',
    })

    expect(builder.gte).toHaveBeenCalledWith('created_at', '2026-12-01T12:30:00.000Z')
    expect(builder.lte).toHaveBeenCalledWith('created_at', '2026-12-10T18:45:00.000Z')
    expect(historyDateBound('2026-12-10')).toBe('2026-12-10T00:00:00.000Z')
    expect(historyDateBound('2026-12-10', true)).toBe('2026-12-10T23:59:59.999Z')
    expect(historyDateBound('')).toBeNull()
  })

  it('normalizes malformed rows defensively', () => {
    expect(normalizeAdminActionRow({})).toEqual({
      id: null,
      admin_id: null,
      action: '',
      target_type: null,
      target_id: null,
      details: {},
      created_at: null,
    })
    expect(normalizeAdminActionRow({ action: 42, details: ['nope'] }).details).toEqual({})
  })

  it('turns query errors into generic copy without leaking backend text', async () => {
    const builder = historyBuilder({
      data: null,
      error: { message: 'permission denied for table admin_actions (secret detail)' },
    })
    client.from.mockReturnValue(builder)

    await expect(supabaseAdmin.listHistory()).rejects.toThrow(ADMIN_ERRORS.history)
    await expect(supabaseAdmin.listHistory()).rejects.not.toThrow(/secret detail/)
  })
})

describe('supabase admin content editor (T19)', () => {
  function contentBuilder(result) {
    const builder = {}
    for (const method of ['select', 'eq', 'in', 'is', 'order', 'limit']) {
      builder[method] = vi.fn(() => builder)
    }
    builder.insert = vi.fn(() => builder)
    builder.update = vi.fn(() => builder)
    builder.single = vi.fn(() => Promise.resolve(result))
    builder.maybeSingle = vi.fn(() => Promise.resolve(result))
    builder.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
    return builder
  }

  // Queue one result per from() call, per table; the last result repeats.
  function serveContent(spec) {
    const queues = new Map(
      Object.entries(spec).map(([table, results]) => [
        table,
        [...(Array.isArray(results) ? results : [results])],
      ]),
    )
    const created = []
    client.from.mockImplementation((table) => {
      const queue = queues.get(table) ?? []
      const result = queue.length > 1 ? queue.shift() : (queue[0] ?? { data: [], error: null })
      const builder = contentBuilder(result)
      created.push({ table, builder })
      return builder
    })
    return created
  }

  const SECTION_ROW = {
    id: 's1',
    slug: 'time-place-object',
    title: 'Time, Place, Object',
    intro_md: 'Intro.',
    sort_order: '1',
    progression: 'open',
    is_active: true,
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
  }
  const QUESTION_ROW = {
    id: 'q1',
    section_id: 's1',
    parent_id: null,
    sort_order: '2',
    title: 'The Quiet Room',
    prompt_md: 'Where am I?',
    points: '100',
    max_attempts: 2,
    check_mode: 'admin',
    requires_answer: true,
    has_pointing_task: true,
    pointing_bonus: '25',
    solution_meta: { time: 'Midnight', place: 'The Observatory', object: 'Telescope' },
    map_x: '12.50',
    map_y: null,
    map_label: null,
    is_active: false,
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
  }

  it('normalizes section and question rows (numeric strings, meta passthrough)', () => {
    expect(normalizeSectionRow(SECTION_ROW)).toMatchObject({
      id: 's1',
      sort_order: 1,
      is_active: true,
    })
    expect(normalizeSectionRow({ ...SECTION_ROW, question_count: '3' }).question_count).toBe(3)
    expect(normalizeQuestionRow(QUESTION_ROW)).toMatchObject({
      id: 'q1',
      sort_order: 2,
      points: 100,
      pointing_bonus: 25,
      map_x: 12.5,
      map_y: null,
      max_attempts: 2,
      solution_meta: { time: 'Midnight', place: 'The Observatory', object: 'Telescope' },
    })
    expect(normalizeQuestionRow({}).check_mode).toBe('auto')
  })

  it('maps editor inputs to snake_case rows; creates default inactive, patches stay partial', () => {
    expect(
      sectionToDbRow({ title: ' Bonus ', slug: 'bonus', progression: 'open' }, { create: true }),
    ).toEqual({ title: 'Bonus', slug: 'bonus', progression: 'open', is_active: false })
    expect(sectionToDbRow({ title: 'Only title' })).toEqual({ title: 'Only title' })

    expect(
      questionToDbRow(
        {
          sectionId: 's1',
          parentId: '',
          title: 'Hop',
          maxAttempts: '',
          mapLabel: '  ',
          mapX: '10.5',
        },
        { create: true },
      ),
    ).toMatchObject({
      section_id: 's1',
      parent_id: null,
      max_attempts: null,
      map_label: null,
      map_x: 10.5,
      check_mode: 'auto',
      requires_answer: true,
      pointing_bonus: 0,
      is_active: false,
    })
    expect(questionToDbRow({ pointingBonus: 5 })).toEqual({ pointing_bonus: 5 })
  })

  it('maps T18 trigger errors (23514) to readable messages with fields, never raw SQL', () => {
    const cases = [
      [
        { code: '23514', message: 'questions: S3 main question 11111111-1111-1111-1111-111111111111 must have 5-7 active sub-questions to be active (has 4)' },
        /5-7 active sub-questions.*has 4/,
        'is_active',
      ],
      [
        { code: '23514', message: 'questions: auto-checked question abc requires_answer but has no accepted answers; an active auto-checked question requires at least one accepted answer' },
        /needs at least one accepted answer/,
        'check_mode',
      ],
      [
        { code: '23514', message: 'questions: question abc has a pointing task but pointing_bonus is 0, a positive bonus is required to activate it' },
        /pointing bonus greater than 0/,
        'pointing_bonus',
      ],
      [
        { code: '23514', message: 'questions: parent 22222222-2222-2222-2222-222222222222 is a sub-question, not a main question' },
        /parent must be a main question/,
        'parent_id',
      ],
      [
        { code: '23514', message: 'questions: parent 22222222-2222-2222-2222-222222222222 does not exist' },
        /parent question was not found/i,
        'parent_id',
      ],
      [
        { code: '23514', message: 'violates check constraint "questions_map_x_check"' },
        /Map X must be between 0 and 100/,
        'map_x',
      ],
      [
        { code: '23505', message: 'duplicate key value violates unique constraint "sections_slug_key"', details: 'Key (slug)=(bonus) already exists.' },
        /slug is already in use/i,
        'slug',
      ],
    ]
    for (const [raw, pattern, field] of cases) {
      const mapped = mapContentError(raw, 'fallback copy')
      expect(mapped.message).toMatch(pattern)
      expect(mapped.field).toBe(field)
      expect(mapped.message).not.toMatch(/questions:|11111111|22222222|violates check constraint|duplicate key/)
    }

    const generic = mapContentError(
      { code: '42501', message: 'permission denied for table sections (secret detail)' },
      ADMIN_ERRORS.content,
    )
    expect(generic.message).toBe(ADMIN_ERRORS.content)
    expect(generic.message).not.toContain('secret detail')

    const missing = mapContentError(
      { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object' },
      ADMIN_ERRORS.content,
      { notFoundMessage: 'Section not found.' },
    )
    expect(missing.message).toBe('Section not found.')
  })

  it('lists sections ordered by sort_order with computed question counts', async () => {
    serveContent({
      sections: {
        data: [
          SECTION_ROW,
          { ...SECTION_ROW, id: 's2', slug: 'the-wiki-hop', title: 'The Wiki Hop', sort_order: 2, is_active: false },
        ],
        error: null,
      },
      questions: {
        data: [
          { section_id: 's1', parent_id: null, is_active: true },
          { section_id: 's1', parent_id: 'q1', is_active: false },
          { section_id: 's2', parent_id: null, is_active: true },
        ],
        error: null,
      },
    })

    const rows = await supabaseAdmin.listSections()
    expect(client.from).toHaveBeenCalledWith('sections')
    expect(rows[0]).toMatchObject({
      slug: 'time-place-object',
      question_count: 2,
      active_question_count: 1,
      main_question_count: 1,
      active_main_count: 1,
    })
    expect(rows[1]).toMatchObject({ question_count: 1, is_active: false })
  })

  it('turns content read errors generic and reports a missing section', async () => {
    serveContent({
      sections: { data: null, error: { code: '42501', message: 'permission denied (secret)' } },
    })
    await expect(supabaseAdmin.listSections()).rejects.toThrow(ADMIN_ERRORS.content)
    await expect(supabaseAdmin.listSections()).rejects.not.toThrow(/secret/)

    serveContent({ sections: { data: null, error: null } })
    await expect(supabaseAdmin.getSection('missing')).rejects.toThrow(/section not found/i)
  })

  it('creates a section inactive by default and maps slug conflicts', async () => {
    const created = serveContent({
      sections: { data: { ...SECTION_ROW, id: 's9', slug: 'bonus-orbit', title: 'Bonus Orbit', is_active: false }, error: null },
      questions: { data: [], error: null },
    })
    const row = await supabaseAdmin.createSection({ title: 'Bonus Orbit', slug: 'bonus-orbit' })
    expect(created[0].builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Bonus Orbit', slug: 'bonus-orbit', is_active: false }),
    )
    expect(row).toMatchObject({ id: 's9', is_active: false, question_count: 0 })

    serveContent({
      sections: {
        data: null,
        error: { code: '23505', message: 'duplicate key value violates unique constraint "sections_slug_key"' },
      },
    })
    await expect(
      supabaseAdmin.createSection({ title: 'Copy', slug: 'bonus-orbit' }),
    ).rejects.toMatchObject({ field: 'slug' })
    await expect(
      supabaseAdmin.createSection({ title: 'Copy', slug: 'bonus-orbit' }),
    ).rejects.toThrow(/already in use/i)
  })

  it('patches only provided fields on update; deleteSection is a deactivation update', async () => {
    const updated = serveContent({
      sections: { data: SECTION_ROW, error: null },
      questions: { data: [], error: null },
    })
    await supabaseAdmin.updateSection('s1', { title: 'Renamed' })
    expect(updated[0].builder.update).toHaveBeenCalledWith({ title: 'Renamed' })
    expect(updated[0].builder.eq).toHaveBeenCalledWith('id', 's1')

    const deleted = serveContent({
      sections: { data: SECTION_ROW, error: null },
      questions: { data: [], error: null },
    })
    await supabaseAdmin.deleteSection('s1')
    expect(deleted[0].builder.update).toHaveBeenCalledWith({ is_active: false })
  })

  it('moves a section by swapping sort_order updates; edge and bad direction handled', async () => {
    const created = serveContent({
      sections: [
        {
          data: [
            { ...SECTION_ROW, id: 's1', sort_order: 1 },
            { ...SECTION_ROW, id: 's2', slug: 'two', sort_order: 2 },
            { ...SECTION_ROW, id: 's3', slug: 'three', sort_order: 3 },
          ],
          error: null,
        },
        { data: null, error: null },
        { data: null, error: null },
      ],
    })
    const moved = await supabaseAdmin.moveSection('s2', 'up')
    expect(moved).toMatchObject({ id: 's2', sort_order: 1 })
    const updates = created.filter((entry) => entry.builder.update.mock.calls.length)
    expect(updates.map((entry) => entry.builder.update.mock.calls[0][0])).toEqual([
      { sort_order: 1 },
      { sort_order: 2 },
    ])

    await expect(supabaseAdmin.moveSection('s1', 'sideways')).rejects.toThrow(/up or down/i)
  })

  it('lists questions with accepted-answer flags (counted, text never selected) and child counts', async () => {
    const created = serveContent({
      questions: {
        data: [
          QUESTION_ROW,
          { ...QUESTION_ROW, id: 'q1-sub', parent_id: 'q1', title: 'Stop 1', sort_order: 1, is_active: true },
        ],
        error: null,
      },
      accepted_answers: {
        data: [{ question_id: 'q1' }, { question_id: 'q1' }, { question_id: 'q1-sub' }],
        error: null,
      },
    })
    const rows = await supabaseAdmin.listQuestions('s1')
    const answersCall = created.find((entry) => entry.table === 'accepted_answers')
    expect(answersCall.builder.select).toHaveBeenCalledWith('question_id')
    expect(answersCall.builder.in).toHaveBeenCalledWith('question_id', ['q1', 'q1-sub'])
    expect(rows[0]).toMatchObject({
      id: 'q1',
      has_accepted_answers: true,
      accepted_answer_count: 2,
      child_count: 1,
      active_child_count: 1,
    })
    expect(rows[1]).toMatchObject({ id: 'q1-sub', has_accepted_answers: true, accepted_answer_count: 1 })
    expect(JSON.stringify(rows)).not.toContain('answer_text')
  })

  it('reads one question with meta from the answers count and a children query', async () => {
    serveContent({
      questions: [
        { data: QUESTION_ROW, error: null },
        { data: [{ id: 'c1', is_active: true }, { id: 'c2', is_active: false }], error: null },
      ],
      accepted_answers: { data: [{ question_id: 'q1' }], error: null },
    })
    const row = await supabaseAdmin.getQuestion('q1')
    expect(row).toMatchObject({
      id: 'q1',
      has_accepted_answers: true,
      accepted_answer_count: 1,
      child_count: 2,
      active_child_count: 1,
    })

    serveContent({ questions: { data: null, error: null } })
    await expect(supabaseAdmin.getQuestion('missing')).rejects.toThrow(/question not found/i)
  })

  it('creates questions inactive by default and surfaces T18 trigger errors mapped', async () => {
    const created = serveContent({
      questions: [
        { data: { ...QUESTION_ROW, is_active: false }, error: null },
        { data: [], error: null },
      ],
      accepted_answers: { data: [], error: null },
    })
    const row = await supabaseAdmin.createQuestion({
      section_id: 's1',
      title: 'New Hop',
      prompt_md: 'Go.',
      checkMode: 'admin',
    })
    expect(created[0].builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({ section_id: 's1', title: 'New Hop', check_mode: 'admin', is_active: false }),
    )
    expect(row.is_active).toBe(false)

    serveContent({
      questions: {
        data: null,
        error: {
          code: '23514',
          message: 'questions: S3 main question 11111111-1111-1111-1111-111111111111 must have 5-7 active sub-questions to be active (has 4)',
        },
      },
    })
    await expect(
      supabaseAdmin.createQuestion({ section_id: 's3', title: 'Main', is_active: true }),
    ).rejects.toMatchObject({ field: 'is_active', code: '23514' })
    await expect(
      supabaseAdmin.createQuestion({ section_id: 's3', title: 'Main', is_active: true }),
    ).rejects.toThrow(/5-7 active sub-questions.*has 4/)
    await expect(
      supabaseAdmin.createQuestion({ section_id: 's3', title: 'Main', is_active: true }),
    ).rejects.not.toThrow(/11111111|questions:/)
  })

  it('updates questions and toggles active through the same update path', async () => {
    const created = serveContent({
      questions: [
        { data: QUESTION_ROW, error: null },
        { data: [], error: null },
      ],
      accepted_answers: { data: [{ question_id: 'q1' }], error: null },
    })
    await supabaseAdmin.updateQuestion('q1', { title: 'Renamed', map_x: 150 })
    expect(created[0].builder.update).toHaveBeenCalledWith({ title: 'Renamed', map_x: 150 })

    const toggled = serveContent({
      questions: [
        { data: { ...QUESTION_ROW, is_active: true }, error: null },
        { data: [], error: null },
      ],
      accepted_answers: { data: [], error: null },
    })
    await supabaseAdmin.setQuestionActive('q1', true)
    expect(toggled[0].builder.update).toHaveBeenCalledWith({ is_active: true })

    serveContent({
      questions: {
        data: null,
        error: { code: '23514', message: 'questions: auto-checked question q1 requires_answer but has no accepted answers; an active auto-checked question requires at least one accepted answer' },
      },
    })
    await expect(supabaseAdmin.setQuestionActive('q1', true)).rejects.toMatchObject({ field: 'check_mode' })
  })

  it('moves a question within siblings (parent filtered with is-null for mains)', async () => {
    const created = serveContent({
      questions: [
        { data: { ...QUESTION_ROW, id: 'q2', sort_order: 2 }, error: null },
        {
          data: [
            { ...QUESTION_ROW, id: 'q1', sort_order: 1 },
            { ...QUESTION_ROW, id: 'q2', sort_order: 2 },
            { ...QUESTION_ROW, id: 'q3', sort_order: 3 },
          ],
          error: null,
        },
        { data: null, error: null },
        { data: null, error: null },
      ],
    })
    const moved = await supabaseAdmin.moveQuestion('q2', 'up')
    expect(moved).toMatchObject({ id: 'q2', sort_order: 1 })
    expect(created[1].builder.is).toHaveBeenCalledWith('parent_id', null)
    const updates = created.filter((entry) => entry.builder.update.mock.calls.length)
    expect(updates.map((entry) => entry.builder.update.mock.calls[0][0])).toEqual([
      { sort_order: 1 },
      { sort_order: 2 },
    ])

    await expect(supabaseAdmin.moveQuestion('q2', 'left')).rejects.toThrow(/up or down/i)
  })
})

describe('supabase admin content editor (T20)', () => {
  function contentBuilder(result) {
    const builder = {}
    for (const method of ['select', 'eq', 'in', 'is', 'order', 'limit']) {
      builder[method] = vi.fn(() => builder)
    }
    builder.insert = vi.fn(() => builder)
    builder.update = vi.fn(() => builder)
    builder.delete = vi.fn(() => builder)
    builder.single = vi.fn(() => Promise.resolve(result))
    builder.maybeSingle = vi.fn(() => Promise.resolve(result))
    builder.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
    return builder
  }

  function serveContent(spec) {
    const queues = new Map(
      Object.entries(spec).map(([table, results]) => [
        table,
        [...(Array.isArray(results) ? results : [results])],
      ]),
    )
    const created = []
    client.from.mockImplementation((table) => {
      const queue = queues.get(table) ?? []
      const result = queue.length > 1 ? queue.shift() : (queue[0] ?? { data: [], error: null })
      const builder = contentBuilder(result)
      created.push({ table, builder })
      return builder
    })
    return created
  }

  const STORY_ROW = {
    id: 'sp1',
    question_id: 'q1',
    sort_order: '2',
    title: 'A Thread',
    body_md: 'Body text.',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
  }
  const MEDIA_ROW = {
    id: 'm1',
    question_id: 'q1',
    story_page_id: null,
    url: 'https://example.test/a.png',
    alt: 'A chart',
    sort_order: '3',
    created_at: '2026-12-01T10:00:00.000Z',
  }
  const ANSWER_ROW = {
    id: 'a1',
    question_id: 'q1',
    answer: 'parallax',
    created_at: '2026-12-01T10:00:00.000Z',
  }

  beforeEach(() => {
    client.storage = { from: vi.fn() }
  })

  it('normalizes story/media/answer rows and maps editor inputs to snake_case', () => {
    expect(normalizeStoryPageRow(STORY_ROW)).toMatchObject({ id: 'sp1', sort_order: 2, title: 'A Thread' })
    expect(normalizeMediaRow(MEDIA_ROW)).toMatchObject({ id: 'm1', sort_order: 3, alt: 'A chart' })
    expect(normalizeAcceptedAnswerRow(ANSWER_ROW)).toEqual(ANSWER_ROW)
    expect(
      storyPageToDbRow({ questionId: 'q1', title: ' T ', bodyMd: 'B', sortOrder: '4' }),
    ).toEqual({ question_id: 'q1', sort_order: 4, title: 'T', body_md: 'B' })
    expect(storyPageToDbRow({ title: 'Only title' })).toEqual({ title: 'Only title' })
    expect(
      mediaToDbRow({ questionId: 'q1', url: ' https://x.test/a.png ', alt: ' A ' }, { create: true }),
    ).toMatchObject({
      question_id: 'q1',
      story_page_id: null,
      url: 'https://x.test/a.png',
      alt: 'A',
      sort_order: null,
    })
    expect(mediaToDbRow({ alt: 'Only alt' })).toEqual({ alt: 'Only alt' })
  })

  it('builds T18 storage paths (uuid + lowercase extension)', () => {
    expect(mediaFileExtension({ name: 'Star Chart.PNG' })).toBe('png')
    expect(mediaFileExtension({ type: 'image/jpeg' })).toBe('jpg')
    expect(mediaFileExtension({})).toBe('bin')
    expect(mediaStoragePath('question', 'q1', { name: 'a.png' })).toMatch(
      /^questions\/q1\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/,
    )
    expect(mediaStoragePath('story_page', 'sp1', { name: 'b.svg' })).toMatch(
      /^story\/sp1\/[0-9a-f-]{36}\.svg$/,
    )
    expect(mediaStoragePath('map', null, { name: 'c.webp' })).toMatch(/^map\/[0-9a-f-]{36}\.webp$/)
  })

  it('maps media alt/owner and last-answer trigger errors to readable copy', () => {
    const alt = mapContentError(
      { code: '23514', message: 'violates check constraint "media_alt_required"' },
      'fallback copy',
    )
    expect(alt.message).toMatch(/alt text is required/i)
    expect(alt.field).toBe('alt')
    expect(alt.message).not.toContain('media_alt_required')

    const owner = mapContentError(
      { code: '23514', message: 'violates check constraint "media_one_owner"' },
      'fallback copy',
    )
    expect(owner.message).toMatch(/exactly one owner/i)
    expect(owner.field).toBe('owner')

    const rawAccepted = {
      code: '23514',
      message: 'questions: auto-checked question q1 requires_answer but has no accepted answers; an active auto-checked question requires at least one accepted answer',
    }
    // Activation context (default) keeps the T19 copy...
    expect(mapContentError(rawAccepted, 'fallback copy').message).toMatch(/needs at least one accepted answer/)
    // ...while the delete-last-answer context maps to add-first copy.
    const last = mapContentError(rawAccepted, 'fallback copy', { lastAnswer: true })
    expect(last.message).toMatch(/replacement accepted answer first.*last accepted answer/i)
    expect(last.field).toBe('answer')
    expect(last.message).not.toContain('questions:')
  })

  it('lists story pages for a question in order', async () => {
    const created = serveContent({
      story_pages: {
        data: [STORY_ROW, { ...STORY_ROW, id: 'sp2', sort_order: 1, title: 'Second' }],
        error: null,
      },
    })
    const rows = await supabaseAdmin.listStoryPages('q1')
    expect(client.from).toHaveBeenCalledWith('story_pages')
    expect(created[0].builder.eq).toHaveBeenCalledWith('question_id', 'q1')
    expect(created[0].builder.order).toHaveBeenCalledWith('sort_order', { ascending: true })
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ id: 'sp1', sort_order: 2 })

    serveContent({
      story_pages: { data: null, error: { code: '42501', message: 'permission denied (secret)' } },
    })
    await expect(supabaseAdmin.listStoryPages('q1')).rejects.toThrow(ADMIN_ERRORS.content)
    await expect(supabaseAdmin.listStoryPages('q1')).rejects.not.toThrow(/secret/)
  })

  it('creates story pages (explicit sort, and next sort when omitted) and patches/deletes', async () => {
    const created = serveContent({
      story_pages: { data: { ...STORY_ROW, id: 'sp9' }, error: null },
    })
    const row = await supabaseAdmin.createStoryPage({
      question_id: 'q1',
      title: 'New Page',
      body_md: 'Fresh text.',
      sort_order: 5,
    })
    expect(created[0].builder.insert).toHaveBeenCalledWith({
      question_id: 'q1',
      sort_order: 5,
      title: 'New Page',
      body_md: 'Fresh text.',
    })
    expect(row).toMatchObject({ id: 'sp9', sort_order: 2 })

    // Omitted sort_order: a max+1 read runs first, then the insert.
    const created2 = serveContent({
      story_pages: [
        { data: [{ sort_order: 2 }, { sort_order: 7 }], error: null },
        { data: { ...STORY_ROW, id: 'sp10', sort_order: 8 }, error: null },
      ],
    })
    const row2 = await supabaseAdmin.createStoryPage({ questionId: 'q1', title: 'Next', bodyMd: 'Body.' })
    expect(created2[1].builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({ question_id: 'q1', sort_order: 8 }),
    )
    expect(row2.id).toBe('sp10')

    const patched = serveContent({ story_pages: { data: STORY_ROW, error: null } })
    await supabaseAdmin.updateStoryPage('sp1', { title: 'Renamed' })
    expect(patched[0].builder.update).toHaveBeenCalledWith({ title: 'Renamed' })
    expect(patched[0].builder.eq).toHaveBeenCalledWith('id', 'sp1')

    const deleted = serveContent({ story_pages: { data: null, error: null } })
    await expect(supabaseAdmin.deleteStoryPage('sp1')).resolves.toMatchObject({ ok: true, id: 'sp1' })
    expect(deleted[0].builder.delete).toHaveBeenCalledWith()
    expect(deleted[0].builder.eq).toHaveBeenCalledWith('id', 'sp1')
  })

  it('moves a story page by swapping sort_order with its neighbour', async () => {
    const created = serveContent({
      story_pages: [
        { data: { ...STORY_ROW, id: 'sp2', sort_order: 2 }, error: null },
        {
          data: [
            { ...STORY_ROW, id: 'sp1', sort_order: 1 },
            { ...STORY_ROW, id: 'sp2', sort_order: 2 },
            { ...STORY_ROW, id: 'sp3', sort_order: 3 },
          ],
          error: null,
        },
        { data: null, error: null },
        { data: null, error: null },
      ],
    })
    const moved = await supabaseAdmin.moveStoryPage('sp2', 'up')
    expect(moved).toMatchObject({ id: 'sp2', sort_order: 1 })
    const updates = created.filter((entry) => entry.builder.update.mock.calls.length)
    expect(updates.map((entry) => entry.builder.update.mock.calls[0][0])).toEqual([
      { sort_order: 1 },
      { sort_order: 2 },
    ])
    await expect(supabaseAdmin.moveStoryPage('sp2', 'left')).rejects.toThrow(/up or down/i)
  })

  it('lists, adds (trimmed) and deletes accepted answers; last-answer refusal maps add-first', async () => {
    const listed = serveContent({ accepted_answers: { data: [ANSWER_ROW], error: null } })
    const rows = await supabaseAdmin.listAcceptedAnswers('q1')
    expect(listed[0].builder.eq).toHaveBeenCalledWith('question_id', 'q1')
    expect(rows).toEqual([ANSWER_ROW])

    const created = serveContent({ accepted_answers: { data: ANSWER_ROW, error: null } })
    const added = await supabaseAdmin.addAcceptedAnswer('q1', '  parallax  ')
    expect(created[0].builder.insert).toHaveBeenCalledWith({ question_id: 'q1', answer: 'parallax' })
    expect(added).toEqual(ANSWER_ROW)

    await expect(supabaseAdmin.addAcceptedAnswer('q1', '   ')).rejects.toMatchObject({ field: 'answer' })
    await expect(
      supabaseAdmin.addAcceptedAnswer({ questionId: 'q1', answer: '' }),
    ).rejects.toThrow(/accepted answer text/i)

    const deleted = serveContent({ accepted_answers: { data: null, error: null } })
    await expect(supabaseAdmin.deleteAcceptedAnswer('a1')).resolves.toMatchObject({ ok: true, id: 'a1' })
    expect(deleted[0].builder.delete).toHaveBeenCalledWith()
    expect(deleted[0].builder.eq).toHaveBeenCalledWith('id', 'a1')

    serveContent({
      accepted_answers: {
        data: null,
        error: {
          code: '23514',
          message: 'questions: auto-checked question q1 requires_answer but has no accepted answers; an active auto-checked question requires at least one accepted answer',
        },
      },
    })
    await expect(supabaseAdmin.deleteAcceptedAnswer('a1')).rejects.toMatchObject({ field: 'answer' })
    await expect(supabaseAdmin.deleteAcceptedAnswer('a1')).rejects.toThrow(/replacement accepted answer first/i)
  })

  it('lists media filtered by owner and refuses both owners at once', async () => {
    const byQuestion = serveContent({ media: { data: [MEDIA_ROW], error: null } })
    const rows = await supabaseAdmin.listMedia({ questionId: 'q1' })
    expect(client.from).toHaveBeenCalledWith('media')
    expect(byQuestion[0].builder.eq).toHaveBeenCalledWith('question_id', 'q1')
    expect(rows).toEqual([{ ...MEDIA_ROW, sort_order: 3 }])

    const byStory = serveContent({ media: { data: [{ ...MEDIA_ROW, question_id: null, story_page_id: 'sp1' }], error: null } })
    await supabaseAdmin.listMedia({ story_page_id: 'sp1' })
    expect(byStory[0].builder.eq).toHaveBeenCalledWith('story_page_id', 'sp1')

    await expect(
      supabaseAdmin.listMedia({ questionId: 'q1', storyPageId: 'sp1' }),
    ).rejects.toThrow(/exactly one owner/i)
  })

  it('creates media with local owner/alt validation, patches and deletes', async () => {
    await expect(
      supabaseAdmin.createMedia({ url: 'https://x.test/a.png', alt: 'A' }),
    ).rejects.toMatchObject({ field: 'owner' })
    await expect(
      supabaseAdmin.createMedia({ question_id: 'q1', story_page_id: 'sp1', url: 'https://x.test/a.png', alt: 'A' }),
    ).rejects.toThrow(/exactly one owner/i)
    await expect(
      supabaseAdmin.createMedia({ question_id: 'q1', url: 'https://x.test/a.png', alt: '  ' }),
    ).rejects.toMatchObject({ field: 'alt' })
    await expect(
      supabaseAdmin.createMedia({ question_id: 'q1', url: 'https://x.test/a.png', alt: ' ' }),
    ).rejects.toThrow(/alt text is required/i)

    const created = serveContent({ media: { data: MEDIA_ROW, error: null } })
    const row = await supabaseAdmin.createMedia({
      question_id: 'q1',
      url: 'https://example.test/a.png',
      alt: 'A chart',
      sort_order: 3,
    })
    expect(created[0].builder.insert).toHaveBeenCalledWith({
      question_id: 'q1',
      story_page_id: null,
      url: 'https://example.test/a.png',
      alt: 'A chart',
      sort_order: 3,
    })
    expect(row).toMatchObject({ id: 'm1', alt: 'A chart' })

    // Server-side alt refusal maps to the same readable copy.
    serveContent({
      media: {
        data: null,
        error: { code: '23514', message: 'violates check constraint "media_alt_required"' },
      },
    })
    await expect(
      supabaseAdmin.createMedia({ question_id: 'q1', url: 'https://x.test/a.png', alt: 'A', sort_order: 1 }),
    ).rejects.toMatchObject({ field: 'alt' })

    const patched = serveContent({ media: { data: MEDIA_ROW, error: null } })
    await supabaseAdmin.updateMedia('m1', { alt: 'Renamed chart' })
    expect(patched[0].builder.update).toHaveBeenCalledWith({ alt: 'Renamed chart' })
    await expect(supabaseAdmin.updateMedia('m1', { alt: ' ' })).rejects.toMatchObject({ field: 'alt' })

    const deleted = serveContent({ media: { data: null, error: null } })
    await expect(supabaseAdmin.deleteMedia('m1')).resolves.toMatchObject({ ok: true, id: 'm1' })
    expect(deleted[0].builder.delete).toHaveBeenCalledWith()
  })

  it('moves media by swapping sort_order with the same-owner neighbour', async () => {
    const created = serveContent({
      media: [
        { data: { ...MEDIA_ROW, id: 'm2', sort_order: 2 }, error: null },
        {
          data: [
            { ...MEDIA_ROW, id: 'm1', sort_order: 1 },
            { ...MEDIA_ROW, id: 'm2', sort_order: 2 },
          ],
          error: null,
        },
        { data: null, error: null },
        { data: null, error: null },
      ],
    })
    const moved = await supabaseAdmin.moveMedia('m2', 'up')
    expect(moved).toMatchObject({ id: 'm2', sort_order: 1 })
    expect(created[1].builder.eq).toHaveBeenCalledWith('question_id', 'q1')
    const updates = created.filter((entry) => entry.builder.update.mock.calls.length)
    expect(updates.map((entry) => entry.builder.update.mock.calls[0][0])).toEqual([
      { sort_order: 1 },
      { sort_order: 2 },
    ])
    await expect(supabaseAdmin.moveMedia('m2', 'left')).rejects.toThrow(/up or down/i)
  })

  it('uploads to hth-media under a uuid path, publishes the URL and inserts the row', async () => {
    const file = { name: 'Star Chart.PNG', type: 'image/png' }
    const upload = vi.fn(() => Promise.resolve({ data: { path: 'ignored' }, error: null }))
    const getPublicUrl = vi.fn((path) => ({
      data: { publicUrl: `https://storage.test/hth-media/${path}` },
    }))
    client.storage.from.mockImplementation((bucket) => {
      expect(bucket).toBe('hth-media')
      return { upload, getPublicUrl }
    })

    const created = serveContent({ media: { data: MEDIA_ROW, error: null } })
    const row = await supabaseAdmin.uploadMedia({
      ownerKind: 'question',
      ownerId: 'q1',
      file,
      alt: 'A chart',
      sort_order: 3,
    })
    expect(upload).toHaveBeenCalledTimes(1)
    const uploadedPath = upload.mock.calls[0][0]
    expect(uploadedPath).toMatch(/^questions\/q1\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/)
    expect(upload.mock.calls[0][1]).toBe(file)
    expect(getPublicUrl).toHaveBeenCalledWith(uploadedPath)
    expect(created[0].builder.insert).toHaveBeenCalledWith({
      question_id: 'q1',
      story_page_id: null,
      url: `https://storage.test/hth-media/${uploadedPath}`,
      alt: 'A chart',
      sort_order: 3,
    })
    expect(row).toMatchObject({ id: 'm1', path: uploadedPath, storage_path: uploadedPath })

    // Story-page owner uses the story/ shape; without alt no row is inserted.
    const bareUpload = vi.fn(() => Promise.resolve({ data: {}, error: null }))
    client.storage.from.mockImplementation(() => ({
      upload: bareUpload,
      getPublicUrl: (path) => ({ data: { publicUrl: `https://storage.test/${path}` } }),
    }))
    client.from.mockClear()
    const bare = await supabaseAdmin.uploadMedia({
      ownerKind: 'story_page',
      ownerId: 'sp1',
      file: { name: 'thread.svg', type: 'image/svg+xml' },
    })
    expect(bare.path).toMatch(/^story\/sp1\/[0-9a-f-]{36}\.svg$/)
    expect(bare).toMatchObject({ story_page_id: 'sp1', question_id: null })
    expect(bare.url).toBe(`https://storage.test/${bare.path}`)
    expect(client.from).not.toHaveBeenCalledWith('media')

    // Blank alt is refused before any upload.
    bareUpload.mockClear()
    await expect(
      supabaseAdmin.uploadMedia({
        ownerKind: 'question',
        ownerId: 'q1',
        file,
        alt: '  ',
      }),
    ).rejects.toMatchObject({ field: 'alt' })
    expect(bareUpload).not.toHaveBeenCalled()

    // Storage failures surface as readable copy, never raw backend text.
    client.storage.from.mockImplementation(() => ({
      upload: () => Promise.resolve({ data: null, error: { message: 'bucket secret detail', code: 'X' } }),
      getPublicUrl: () => ({ data: { publicUrl: 'https://storage.test/x' } }),
    }))
    await expect(
      supabaseAdmin.uploadMedia({ ownerKind: 'question', ownerId: 'q1', file, alt: 'A' }),
    ).rejects.toThrow(/could not upload this image/i)
    await expect(
      supabaseAdmin.uploadMedia({ ownerKind: 'question', ownerId: 'q1', file, alt: 'A' }),
    ).rejects.not.toThrow(/secret detail/)
  })
})

describe('supabase admin game config + join code (T21)', () => {
  const HASH_ROW = { key: 'join_code_hash', value: '$2b$10$supersecrethashvalue' }

  function configBuilder(result) {
    const builder = {}
    for (const method of ['select', 'in', 'eq', 'order']) {
      builder[method] = vi.fn(() => builder)
    }
    builder.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
    return builder
  }

  it('reads only the whitelist keys and never copies a hash row into the result', async () => {
    const builder = configBuilder({
      data: [
        { key: 'event_name', value: 'Hunting the Heavens 2027' },
        { key: 'registration_open', value: true },
        HASH_ROW,
        { key: 'map_image_url', value: '/map-placeholder.svg' },
        { key: 'map_width', value: '1600' },
        { key: 'map_height', value: 1000 },
        { key: 'something_else', value: 'nope' },
      ],
      error: null,
    })
    client.from.mockReturnValue(builder)

    const config = await supabaseAdmin.getConfig()

    expect(client.from).toHaveBeenCalledWith('game_config')
    expect(builder.select).toHaveBeenCalledWith('key, value')
    expect(builder.in).toHaveBeenCalledWith('key', [...GAME_CONFIG_KEYS])
    expect(Object.keys(config).sort()).toEqual([...GAME_CONFIG_KEYS].sort())
    expect(config).toEqual({
      event_name: 'Hunting the Heavens 2027',
      registration_open: true,
      map_image_url: '/map-placeholder.svg',
      map_width: 1600,
      map_height: 1000,
    })
    expect(JSON.stringify(config)).not.toContain('supersecrethashvalue')
    expect(JSON.stringify(config)).not.toContain('$2b$')
    expect(config).not.toHaveProperty('join_code_hash')
  })

  it('normalizes flat objects and missing rows defensively', () => {
    expect(
      normalizeGameConfigRows([
        { event_name: '  Winter Hunt ', registration_open: 'true', map_width: '0', map_height: 12.5 },
      ]),
    ).toEqual({
      event_name: 'Winter Hunt',
      registration_open: true,
      map_image_url: null,
      map_width: null,
      map_height: null,
    })
    expect(normalizeGameConfigRows([])).toEqual({
      event_name: null,
      registration_open: null,
      map_image_url: null,
      map_width: null,
      map_height: null,
    })
    expect(normalizeGameConfigRows(null).event_name).toBeNull()
  })

  it('maps read errors to generic copy without leaking backend text', async () => {
    client.from.mockReturnValue(
      configBuilder({ data: null, error: { message: 'permission denied for game_config secret' } }),
    )
    await expect(supabaseAdmin.getConfig()).rejects.toThrow(ADMIN_ERRORS.config)
    await expect(supabaseAdmin.getConfig()).rejects.not.toThrow(/secret/)
  })

  it('validates config values against the whitelist before any RPC', () => {
    expect(validateConfigValue('registration_open', false)).toBe(false)
    expect(validateConfigValue('map_width', '2000')).toBe(2000)
    expect(validateConfigValue('event_name', '  Hunt  ')).toBe('Hunt')
    expect(() => validateConfigValue('join_code_hash', 'x')).toThrow(/cannot be changed here/)
    expect(() => validateConfigValue('nope', 'x')).toThrow(/cannot be changed here/)
    expect(() => validateConfigValue('registration_open', 'false')).toThrow(/on or off/)
    expect(() => validateConfigValue('map_width', 0)).toThrow(/positive whole number/)
    expect(() => validateConfigValue('map_height', 2.5)).toThrow(/positive whole number/)
    expect(() => validateConfigValue('map_image_url', '  ')).toThrow(/map an image URL/)
    expect(JOIN_CODE_MIN_LENGTH).toBe(6)
  })

  it('writes one key per admin_set_config call with typed args', async () => {
    client.rpc.mockResolvedValue({ data: null, error: null })

    await expect(supabaseAdmin.setConfig('registration_open', false)).resolves.toEqual({
      ok: true,
      key: 'registration_open',
    })
    expect(client.rpc).toHaveBeenCalledWith('admin_set_config', {
      p_key: 'registration_open',
      p_value: false,
    })

    await supabaseAdmin.setConfig('map_width', 2000)
    expect(client.rpc).toHaveBeenLastCalledWith('admin_set_config', {
      p_key: 'map_width',
      p_value: 2000,
    })

    client.rpc.mockClear()
    await expect(supabaseAdmin.setConfig('join_code_hash', '$2b$10$x')).rejects.toThrow(
      /cannot be changed here/,
    )
    await expect(supabaseAdmin.setConfig('event_name', ' ')).rejects.toThrow(/event a name/)
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('maps RPC failures to generic copy for setConfig', async () => {
    client.rpc.mockResolvedValue({
      data: null,
      error: { message: 'admin_set_config: unknown secret detail' },
    })
    await expect(supabaseAdmin.setConfig('event_name', 'Hunt')).rejects.toThrow(ADMIN_ERRORS.configSave)
    await expect(supabaseAdmin.setConfig('event_name', 'Hunt')).rejects.not.toThrow(/secret detail/)
  })

  it('rotates via admin_rotate_join_code, trims, and never returns the code', async () => {
    client.rpc.mockResolvedValue({ data: null, error: null })

    const result = await supabaseAdmin.rotateJoinCode('  BRANDNEWCODE  ')
    expect(result).toEqual({ ok: true })
    expect(JSON.stringify(result)).not.toContain('BRANDNEWCODE')
    expect(client.rpc).toHaveBeenCalledWith('admin_rotate_join_code', { p_code: 'BRANDNEWCODE' })

    client.rpc.mockClear()
    await expect(supabaseAdmin.rotateJoinCode('short')).rejects.toThrow(/at least 6 characters/)
    await expect(supabaseAdmin.rotateJoinCode('     ')).rejects.toThrow(/at least 6 characters/)
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('maps rotation failures to generic copy without the code or backend text', async () => {
    client.rpc.mockResolvedValue({
      data: null,
      error: { message: 'permission denied (secret detail $2b$10$hash)' },
    })
    await expect(supabaseAdmin.rotateJoinCode('BRANDNEWCODE')).rejects.toThrow(ADMIN_ERRORS.rotateJoinCode)
    await expect(supabaseAdmin.rotateJoinCode('BRANDNEWCODE')).rejects.not.toThrow(/secret detail/)
    await expect(supabaseAdmin.rotateJoinCode('BRANDNEWCODE')).rejects.not.toThrow(/BRANDNEWCODE/)
  })
})
