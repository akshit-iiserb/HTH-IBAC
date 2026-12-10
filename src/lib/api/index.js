/**
 * Data-access interface.
 *
 * Every screen imports from this module - never from an adapter or from
 * Supabase directly. Two adapters implement the same contract:
 *   - `./supabase.js`  real backend (env-configured)
 *   - `./mock/`        in-memory fixtures for VITE_USE_MOCKS=1
 *
 * Shapes and rules are documented in `specs/DATA_MODEL.md`.
 */

import { mockAdmin, mockAuth, mockGame, mockRealtime } from './mock/index.js'
import {
  supabaseAdmin,
  supabaseAuth,
  supabaseGame,
  supabaseRealtime,
} from './supabase.js'

export function isMockMode() {
  return ['1', 'true'].includes(String(import.meta.env.VITE_USE_MOCKS).toLowerCase())
}

function notImplemented(name) {
  return () => {
    throw new Error(`API method "${name}" is not implemented yet`)
  }
}

function authAdapter() {
  return isMockMode() ? mockAuth : supabaseAuth
}

function gameAdapter() {
  return isMockMode() ? mockGame : supabaseGame
}

function adminAdapter() {
  return isMockMode() ? mockAdmin : supabaseAdmin
}

function realtimeAdapter() {
  return isMockMode() ? mockRealtime : supabaseRealtime
}

/**
 * Auth: register (join code), login, logout, session persistence.
 * Adapter is resolved per call so `VITE_USE_MOCKS` stays the single switch.
 */
export const auth = {
  register: (details) => authAdapter().register(details),
  login: (details) => authAdapter().login(details),
  logout: () => authAdapter().logout(),
  getSession: () => authAdapter().getSession(),
  onChange: (listener) => authAdapter().onChange(listener),
}

/** Contestant game reads and actions. */
export const game = {
  getTeamState: () => gameAdapter().getTeamState(),
  getSectionContent: (sectionId) => gameAdapter().getSectionContent(sectionId),
  submitAnswer: (questionId, answer) => gameAdapter().submitAnswer(questionId, answer),
  completeStoryHop: (questionId) => gameAdapter().completeStoryHop(questionId),
  requestPointing: (questionId) => gameAdapter().requestPointing(questionId),
  heartbeat: notImplemented('game.heartbeat'),
}

/** Admin reads and actions. */
export const admin = {
  login: (details) => adminAdapter().login(details),
  logout: () => adminAdapter().logout(),
  getSession: () => adminAdapter().getSession(),
  getOverview: () => adminAdapter().getOverview(),
  listPendingSubmissions: () => adminAdapter().listPendingSubmissions(),
  listTeams: notImplemented('admin.listTeams'),
  getTeam: notImplemented('admin.getTeam'),
  reviewSubmission: (submissionId, options) =>
    adminAdapter().reviewSubmission(submissionId, options),
  setSectionUnlock: notImplemented('admin.setSectionUnlock'),
  resetQuestion: notImplemented('admin.resetQuestion'),
  rotateJoinCode: notImplemented('admin.rotateJoinCode'),
  setConfig: notImplemented('admin.setConfig'),
  listHistory: notImplemented('admin.listHistory'),
}

/** Realtime subscriptions; adapters must clean up on unsubscribe. */
export const realtime = {
  subscribeTeam: (teamId, handlers) => realtimeAdapter().subscribeTeam(teamId, handlers),
  // Admin channels (admin:overview / admin:feed / admin:team:<id>) are wired
  // with the Phase C admin screens; the adapter contract stays here.
  subscribeAdmin: notImplemented('realtime.subscribeAdmin'),
}
