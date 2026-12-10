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
  listTeams: () => adminAdapter().listTeams(),
  getTeam: (teamId) => adminAdapter().getTeam(teamId),
  reviewSubmission: (submissionId, options) =>
    adminAdapter().reviewSubmission(submissionId, options),
  setSectionUnlock: (teamId, sectionId, unlocked) =>
    adminAdapter().setSectionUnlock(teamId, sectionId, unlocked),
  resetQuestion: (teamId, questionId) =>
    adminAdapter().resetQuestion(teamId, questionId),
  // Canonical interface form is resetTeamCredentials({ teamId, newPassword?,
  // revokeSessions }); adapters also accept the positional (teamId, options)
  // form, so both are passed through unchanged.
  resetTeamCredentials: (teamIdOrOptions, options) => {
    const adapter = adminAdapter()
    const fn = adapter.resetTeamCredentials ?? adapter.resetTeamAccess
    return fn(teamIdOrOptions, options)
  },
  resetTeamAccess: (teamId, options) => {
    const adapter = adminAdapter()
    const fn = adapter.resetTeamAccess ?? adapter.resetTeamCredentials
    return fn(teamId, options)
  },
  rotateJoinCode: notImplemented('admin.rotateJoinCode'),
  setConfig: notImplemented('admin.setConfig'),
  // Audit log page (RF17): both adapters accept
  // { limit, offset, action?, actionPrefix?, adminId?, from?, to? } and
  // return normalized rows newest first.
  listHistory: (options) => adminAdapter().listHistory(options),
  // Content editor (T19): sections + questions over direct table access
  // (admin RLS). Rows use the table columns (snake_case); question rows
  // also carry `has_accepted_answers` / `accepted_answer_count` (a flag,
  // never answer text) and child counts. Creates default inactive;
  // `deleteSection` and `setQuestionActive(id, false)` are the only
  // destructive-looking paths and both merely deactivate (soft delete).
  // `moveSection` / `moveQuestion(id, 'up' | 'down')` swap sort_order
  // with the neighbouring row/sibling.
  listSections: () => adminAdapter().listSections(),
  getSection: (sectionId) => adminAdapter().getSection(sectionId),
  createSection: (input) => adminAdapter().createSection(input),
  updateSection: (sectionId, input) => adminAdapter().updateSection(sectionId, input),
  deleteSection: (sectionId) => adminAdapter().deleteSection(sectionId),
  moveSection: (sectionId, direction) => adminAdapter().moveSection(sectionId, direction),
  listQuestions: (sectionId) => adminAdapter().listQuestions(sectionId),
  getQuestion: (questionId) => adminAdapter().getQuestion(questionId),
  createQuestion: (input) => adminAdapter().createQuestion(input),
  updateQuestion: (questionId, input) => adminAdapter().updateQuestion(questionId, input),
  setQuestionActive: (questionId, active) =>
    adminAdapter().setQuestionActive(questionId, active),
  moveQuestion: (questionId, direction) => adminAdapter().moveQuestion(questionId, direction),
}

/** Realtime subscriptions; adapters must clean up on unsubscribe. */
export const realtime = {
  subscribeTeam: (teamId, handlers) => realtimeAdapter().subscribeTeam(teamId, handlers),
  // Admin channels (admin:overview / admin:feed / admin:team:<id>) per the
  // T11 contract in ./realtime.js; screens treat events as refetch hints.
  subscribeAdmin: (channel, handlers) => realtimeAdapter().subscribeAdmin(channel, handlers),
}
