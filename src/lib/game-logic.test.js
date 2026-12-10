import { describe, expect, it } from 'vitest'
import {
  isSectionComplete,
  nextAttemptState,
  normalizeAnswer,
  pointsFor,
} from './game-logic.js'

describe('normalizeAnswer', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normalizeAnswer('  The   Moon ')).toBe('the moon')
  })

  it('strips accents and punctuation', () => {
    expect(normalizeAnswer('Café, au lait!')).toBe('cafe au lait')
  })

  it('keeps digits and splits on other characters', () => {
    expect(normalizeAnswer('M-42/Orion')).toBe('m 42 orion')
  })

  it('handles empty input', () => {
    expect(normalizeAnswer('')).toBe('')
    expect(normalizeAnswer(null)).toBe('')
  })

  it('matches the SQL fixtures documented for normalize_answer', () => {
    // supabase/README.md section 8: these must equal the SQL outputs.
    expect(normalizeAnswer('café')).toBe('cafe')
    expect(normalizeAnswer('The  Moon!')).toBe('the moon')
    expect(normalizeAnswer('M-42/Orion')).toBe('m 42 orion')
    expect(normalizeAnswer('')).toBe('')
  })
})

describe('nextAttemptState', () => {
  it('consumes one attempt on a wrong auto-checked answer', () => {
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 0, maxAttempts: 2, correct: false }),
    ).toEqual({ status: 'available', attemptsUsed: 1 })
  })

  it('locks as failed on the last wrong attempt', () => {
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 1, maxAttempts: 2, correct: false }),
    ).toEqual({ status: 'failed', attemptsUsed: 2 })
  })

  it('solves on a correct answer and consumes the attempt', () => {
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 0, maxAttempts: 2, correct: true }),
    ).toEqual({ status: 'solved', attemptsUsed: 1 })
  })

  it('never locks an unlimited question on a wrong answer', () => {
    const first = nextAttemptState({
      status: 'available',
      attemptsUsed: 0,
      maxAttempts: null,
      correct: false,
    })
    expect(first).toEqual({ status: 'available', attemptsUsed: 1 })
    const second = nextAttemptState({
      status: first.status,
      attemptsUsed: first.attemptsUsed,
      maxAttempts: null,
      correct: false,
    })
    expect(second).toEqual({ status: 'available', attemptsUsed: 2 })
  })

  it('queues admin-checked answers for review, right or wrong', () => {
    expect(
      nextAttemptState({
        status: 'available',
        attemptsUsed: 0,
        maxAttempts: 2,
        correct: true,
        checkMode: 'admin',
      }),
    ).toEqual({ status: 'pending', attemptsUsed: 1 })
    expect(
      nextAttemptState({
        status: 'available',
        attemptsUsed: 0,
        maxAttempts: 2,
        correct: false,
        checkMode: 'admin',
      }),
    ).toEqual({ status: 'pending', attemptsUsed: 1 })
  })

  it('keeps a question pending while a submission awaits review', () => {
    expect(nextAttemptState({ status: 'pending', attemptsUsed: 1, maxAttempts: 2 })).toEqual({
      status: 'pending',
      attemptsUsed: 1,
    })
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 1, maxAttempts: 2, pending: true }),
    ).toEqual({ status: 'pending', attemptsUsed: 1 })
  })

  it('resolves review without consuming another attempt', () => {
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 1, maxAttempts: 2, review: 'approved' }),
    ).toEqual({ status: 'solved', attemptsUsed: 1 })
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 1, maxAttempts: 2, review: 'rejected' }),
    ).toEqual({ status: 'available', attemptsUsed: 1 })
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 2, maxAttempts: 2, review: 'rejected' }),
    ).toEqual({ status: 'failed', attemptsUsed: 2 })
  })

  it('treats solved and failed as terminal', () => {
    expect(
      nextAttemptState({ status: 'solved', attemptsUsed: 1, maxAttempts: 2, correct: false }),
    ).toEqual({ status: 'solved', attemptsUsed: 1 })
    expect(
      nextAttemptState({ status: 'failed', attemptsUsed: 2, maxAttempts: 2, correct: true }),
    ).toEqual({ status: 'failed', attemptsUsed: 2 })
  })

  it('does not consume an attempt for a blank answer', () => {
    expect(
      nextAttemptState({ status: 'available', attemptsUsed: 0, maxAttempts: 2, correct: null }),
    ).toEqual({ status: 'available', attemptsUsed: 0 })
  })
})

describe('isSectionComplete', () => {
  it('requires every active main question to be solved', () => {
    const questions = [
      { id: 'm1', parent_id: null, status: 'solved' },
      { id: 'm2', parent_id: null, status: 'available' },
      { id: 'c1', parent_id: 'm2', status: 'solved' },
    ]
    expect(isSectionComplete(questions)).toBe(false)
    expect(
      isSectionComplete(questions.map((q) => (q.id === 'm2' ? { ...q, status: 'solved' } : q))),
    ).toBe(true)
  })

  it('ignores sub-questions and inactive mains', () => {
    expect(
      isSectionComplete([
        { id: 'm1', parent_id: null, status: 'solved' },
        { id: 'm2', parent_id: null, status: 'available', is_active: false },
        { id: 'c1', parent_id: 'm1', status: 'available' },
      ]),
    ).toBe(true)
  })

  it('never completes an empty section', () => {
    expect(isSectionComplete([])).toBe(false)
    expect(isSectionComplete(null)).toBe(false)
  })
})

describe('pointsFor', () => {
  const solved = {
    status: 'solved',
    points: 100,
    has_pointing_task: true,
    pointing_bonus: 25,
  }

  it('awards the question points only when solved', () => {
    expect(pointsFor(solved)).toBe(100)
    expect(pointsFor({ ...solved, status: 'available' })).toBe(0)
    expect(pointsFor({ ...solved, status: 'failed' })).toBe(0)
  })

  it('adds an approved pointing bonus once', () => {
    expect(pointsFor(solved, true)).toBe(125)
    expect(pointsFor({ ...solved, has_pointing_task: false }, true)).toBe(100)
    expect(pointsFor({ ...solved, status: 'available' }, true)).toBe(0)
  })

  it('survives missing numbers', () => {
    expect(pointsFor({ status: 'solved' })).toBe(0)
    expect(pointsFor(null)).toBe(0)
  })
})
