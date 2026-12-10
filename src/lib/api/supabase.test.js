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
  GAME_ERRORS,
  historyDateBound,
  normalizeAdminActionRow,
  normalizeAdminSession,
  normalizeSession,
  supabaseAdmin,
  supabaseAuth,
  supabaseGame,
  supabaseRealtime,
  toSyntheticEmail,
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
