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
})
