// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const adminMock = vi.hoisted(() => ({
  listPendingSubmissions: vi.fn(),
  reviewSubmission: vi.fn(),
}))

vi.mock('../lib/api/index.js', () => ({
  admin: adminMock,
  isMockMode: () => true,
}))

import { renderAdminFeed } from './feed.js'

const PENDING = [
  {
    submission_id: 'sub-1',
    team_id: 'team-andromeda',
    display_name: 'Team Andromeda',
    question_id: 'q-1',
    question_title: 'The Long Exposure',
    kind: 'answer',
    answer_text: '8 minutes',
    check_source: 'admin',
    created_at: '2026-12-10T10:00:00.000Z',
  },
  {
    submission_id: 'sub-2',
    team_id: 'team-cassiopeia',
    display_name: 'Team Cassiopeia',
    question_id: 'q-2',
    question_title: 'The Quiet Room',
    kind: 'pointing',
    answer_text: null,
    check_source: 'admin',
    created_at: '2026-12-10T10:05:00.000Z',
  },
]

function mount() {
  const region = document.createElement('div')
  const dispose = renderAdminFeed(region)
  return { region, dispose }
}

async function mountWithRows() {
  adminMock.listPendingSubmissions.mockResolvedValue(PENDING)
  const mounted = mount()
  await vi.waitFor(() =>
    expect(mounted.region.querySelectorAll('.table tbody tr')).toHaveLength(2),
  )
  return mounted
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

describe('verification feed', () => {
  it('lists pending answers and pointing checks with team and question', async () => {
    const { region, dispose } = await mountWithRows()

    const rows = [...region.querySelectorAll('.table tbody tr')]
    expect(rows[0].textContent).toContain('Team Andromeda')
    expect(rows[0].textContent).toContain('The Long Exposure')
    expect(rows[0].textContent).toContain('8 minutes')
    expect(rows[1].textContent).toContain('Team Cassiopeia')
    expect(rows[1].textContent).toContain('Pointing check')
    expect(region.querySelector('.feed-toolbar__meta').textContent).toMatch(/2 pending/i)
    dispose()
  })

  it('filters by kind and by team or question search', async () => {
    const { region, dispose } = await mountWithRows()

    region.querySelector('[data-filter="pointing"]').click()
    expect(region.querySelectorAll('.table tbody tr')).toHaveLength(1)
    expect(region.textContent).toContain('The Quiet Room')
    expect(region.textContent).not.toContain('The Long Exposure')

    const search = region.querySelector('.feed-search input')
    search.value = 'andromeda'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() =>
      expect(region.querySelector('[data-state="filtered-empty"]')).not.toBeNull(),
    )

    region.querySelector('[data-state="filtered-empty"] button').click()
    expect(region.querySelectorAll('.table tbody tr')).toHaveLength(2)
    expect(region.querySelector('[data-filter="all"]').getAttribute('aria-pressed')).toBe('true')
    dispose()
  })

  it('approves after confirmation and refreshes the feed', async () => {
    adminMock.reviewSubmission.mockResolvedValue({ message: 'Answer approved.' })
    const { region, dispose } = await mountWithRows()

    region.querySelector('[data-submission="sub-1"] [data-action="approve"]').click()
    const layer = region.querySelector('.dialog-layer')
    expect(layer.hidden).toBe(false)
    expect(layer.textContent).toMatch(/marked solved/i)

    region.querySelector('[data-action="confirm"]').click()

    await vi.waitFor(() =>
      expect(adminMock.reviewSubmission).toHaveBeenCalledWith('sub-1', {
        decision: 'approved',
        note: null,
      }),
    )
    await vi.waitFor(() => expect(adminMock.listPendingSubmissions).toHaveBeenCalledTimes(2))
    expect(region.querySelector('.dialog-layer')).toBeNull()
    dispose()
  })

  it('requires a note before rejecting and sends it to the adapter', async () => {
    adminMock.reviewSubmission.mockResolvedValue({ message: 'Answer rejected.' })
    const { region, dispose } = await mountWithRows()

    region.querySelector('[data-submission="sub-1"] [data-action="reject"]').click()
    region.querySelector('[data-action="confirm"]').click()

    expect(adminMock.reviewSubmission).not.toHaveBeenCalled()
    expect(region.querySelector('.feed-dialog__status').hidden).toBe(false)
    expect(region.querySelector('.feed-dialog__status').textContent).toMatch(/add a note/i)

    const note = region.querySelector('#feed-reject-note')
    note.value = 'Check the units.'
    region.querySelector('[data-action="confirm"]').click()

    await vi.waitFor(() =>
      expect(adminMock.reviewSubmission).toHaveBeenCalledWith('sub-1', {
        decision: 'rejected',
        note: 'Check the units.',
      }),
    )
    dispose()
  })

  it('guards a double action while the review is in flight', async () => {
    let resolveReview
    adminMock.reviewSubmission.mockReturnValue(
      new Promise((resolve) => {
        resolveReview = resolve
      }),
    )
    const { region, dispose } = await mountWithRows()

    region.querySelector('[data-submission="sub-1"] [data-action="approve"]').click()
    const confirm = region.querySelector('[data-action="confirm"]')
    confirm.click()
    confirm.click()

    expect(adminMock.reviewSubmission).toHaveBeenCalledTimes(1)
    expect(confirm.disabled).toBe(true)

    resolveReview({ message: 'Answer approved.' })
    await vi.waitFor(() => expect(adminMock.listPendingSubmissions).toHaveBeenCalledTimes(2))
    dispose()
  })

  it('renders the empty state when nothing is pending', async () => {
    adminMock.listPendingSubmissions.mockResolvedValue([])
    const { region, dispose } = mount()

    await vi.waitFor(() => expect(region.querySelector('[data-state="empty"]')).not.toBeNull())
    expect(region.textContent).toContain('All clear. No submissions waiting.')
    dispose()
  })

  it('renders an error state and retries', async () => {
    adminMock.listPendingSubmissions
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([])
    const { region, dispose } = mount()

    await vi.waitFor(() => expect(region.querySelector('.panel--error')).not.toBeNull())
    expect(region.querySelector('.feed-toolbar__meta').textContent).toMatch(/signal lost/i)

    ;[...region.querySelectorAll('button')]
      .find((button) => button.textContent === 'Retry')
      .click()

    await vi.waitFor(() => expect(region.querySelector('[data-state="empty"]')).not.toBeNull())
    expect(region.querySelector('.panel--error')).toBeNull()
    dispose()
  })

  it('cleans up its refresh timer on navigation', async () => {
    adminMock.listPendingSubmissions.mockResolvedValue([])
    const clearInterval = vi.spyOn(window, 'clearInterval')
    const { dispose } = mount()

    dispose()

    expect(clearInterval).toHaveBeenCalled()
    clearInterval.mockRestore()
  })
})
