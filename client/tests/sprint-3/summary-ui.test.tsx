import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../../src/App'
import { percent } from '../../src/summary/SummaryPage'
import { fail, fakeApi, ok, type Route } from '../helpers/fakeApi'

// F-12 summary page (contract docs/sprints/sprint-3/F-12-summary-export.md,
// AC-12-8): STS TEST-UI-12, summary part. The phone-width table scroll is the
// manual check MAN-12-01; here the scroll container class is checked.
const student = { id: 3, name: 'Alpha Student 1', email: 'alpha1@coursepm.test', role: 'STUDENT' }
const supervisor = { id: 2, name: 'Dr. Supervisor Two', email: 'supervisor2@coursepm.test', role: 'SUPERVISOR' }

const row = (id: number, name: string, over: Record<string, unknown> = {}) => ({
  team: { id, name, courseCode: 'CPE334' }, milestones: 4, due: 2, onTime: 1, onTimeRate: 0.5, overdue: 1, awaitingFeedback: 1, ...over,
})
const summary = (over: Record<string, unknown> = {}) => ({
  generatedAt: '2026-12-12T05:00:00.000Z',
  totals: { milestones: 9, due: 10, onTime: 3, onTimeRate: 0.3, overdue: 2, awaitingFeedback: 1 },
  teams: [
    row(21, 'Team Beta', { due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 }),
    row(22, 'Team Gamma', { due: 8, onTime: 1, onTimeRate: 0.125, overdue: 2, awaitingFeedback: 0 }),
    row(23, 'Team Delta', { overdue: 0, awaitingFeedback: 1 }),
  ],
  overdue: [{ teamId: 22, teamName: 'Team Gamma', milestoneId: 31, title: 'Proposal', deadline: '2026-12-10T11:00:00.000Z' }],
  awaitingFeedback: [{
    teamId: 23, teamName: 'Team Delta', milestoneId: 41, title: 'Design review', revision: 2,
    submittedAt: '2026-12-11T11:00:00.000Z', submittedBy: { id: 7, name: 'Delta Student' },
  }],
  ...over,
})

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}
function summaryApi(routes: Record<string, Route>, user: object = supervisor) {
  return fakeApi({ 'GET /api/auth/me': ok({ user }), 'GET /api/teams': ok({ items: [] }), ...routes })
}
const rowOf = (name: string) => screen.getByRole('row', { name: new RegExp(`^${name}`) })
const cells = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => c.textContent)

afterEach(() => vi.unstubAllGlobals())

describe('TEST-UI-12 (AC-12-8): percent()', () => {
  it('rounds half up to a whole percent even where rate × 100 is not exact in floating point', () => {
    expect(percent(null)).toBe('—')
    expect(percent(0)).toBe('0 %')
    expect(percent(0.125)).toBe('13 %')
    expect(percent(0.285)).toBe('29 %') // 0.285 * 100 = 28.499999999999996
    expect(percent(0.145)).toBe('15 %') // 0.145 * 100 = 14.499999999999998
    expect(percent(0.6667)).toBe('67 %')
    expect(percent(1)).toBe('100 %')
  })
})

describe('TEST-UI-12 (AC-12-8): summary page', () => {
  it('shows the title, the per-team rows and the totals, with the rate as a whole percent (half up) or "—"', async () => {
    summaryApi({ 'GET /api/summary': ok(summary()) })
    renderAt('/summary')
    expect(await screen.findByRole('heading', { level: 1, name: 'Summary of my teams' })).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      ['Team', 'Milestones', 'Due', 'On-time rate', 'Overdue', 'Awaiting feedback'],
    )
    expect(cells(rowOf('Team Beta'))).toEqual(['4', '0', '—', '0', '0'])
    expect(cells(rowOf('Team Gamma'))).toEqual(['4', '8', '13 %', '2', '0'])
    expect(cells(rowOf('All teams'))).toEqual(['9', '10', '30 %', '2', '1'])
  })

  it('non-zero overdue and awaiting numbers link to the filtered board; zero counts and the totals row are plain text', async () => {
    summaryApi({ 'GET /api/summary': ok(summary()) })
    renderAt('/summary')
    await screen.findByRole('heading', { level: 1, name: 'Summary of my teams' })
    expect(within(rowOf('Team Gamma')).getByRole('link', { name: '2' })).toHaveAttribute('href', '/teams/22/board?state=OVERDUE')
    expect(within(rowOf('Team Delta')).getByRole('link', { name: '1' })).toHaveAttribute('href', '/teams/23/board?state=SUBMITTED')
    // Team names link to the team page; Beta has only zero counts, so its only link is its name.
    expect(within(rowOf('Team Beta')).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/teams/21'])
    expect(within(rowOf('All teams')).queryAllByRole('link')).toHaveLength(0)
  })

  it('lists overdue milestones and work waiting for feedback, each linking to the milestone', async () => {
    summaryApi({ 'GET /api/summary': ok(summary()) })
    renderAt('/summary')
    const overdue = await screen.findByRole('region', { name: 'Overdue milestones' })
    expect(within(overdue).getByRole('link', { name: 'Proposal' })).toHaveAttribute('href', '/milestones/31')
    expect(within(overdue).getByText('Team Gamma · deadline 10 Dec 2026 18:00')).toBeInTheDocument()
    const waiting = screen.getByRole('region', { name: 'Waiting for feedback' })
    expect(within(waiting).getByRole('link', { name: 'Design review' })).toHaveAttribute('href', '/milestones/41')
    expect(within(waiting).getByText('Team Delta · revision 2 by Delta Student, waiting since 11 Dec 2026 18:00')).toBeInTheDocument()
  })

  it('empty lists say so', async () => {
    summaryApi({ 'GET /api/summary': ok(summary({ overdue: [], awaitingFeedback: [] })) })
    renderAt('/summary')
    expect(await screen.findByText('No overdue milestones.')).toBeInTheDocument()
    expect(screen.getByText('Nothing is waiting for feedback.')).toBeInTheDocument()
  })

  it('the table scrolls inside its own container (MAN-12-01 checks the real width)', async () => {
    summaryApi({ 'GET /api/summary': ok(summary()) })
    renderAt('/summary')
    const table = await screen.findByRole('table')
    expect(table.parentElement).toHaveClass('table-responsive')
  })

  it('shows the shared spinner while pending', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) =>
      url === '/api/auth/me'
        ? Promise.resolve(new Response(JSON.stringify({ user: supervisor }), { status: 200 }))
        : new Promise<Response>(() => {})))
    renderAt('/summary')
    const main = await screen.findByRole('main')
    expect(within(main).getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })

  it('a supervisor with no team sees the shared empty state', async () => {
    summaryApi({ 'GET /api/summary': ok(summary({ teams: [], overdue: [], awaitingFeedback: [], totals: { milestones: 0, due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 } })) })
    renderAt('/summary')
    expect(await screen.findByText('You are not assigned to any team.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('an error shows the alert with Retry, and Retry requests the summary again', async () => {
    let n = 0
    const calls = summaryApi({
      'GET /api/summary': () => (++n === 1 ? fail(500, 'INTERNAL_ERROR', 'Unexpected server error.')() : ok(summary())()),
    })
    renderAt('/summary')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Unexpected server error.')
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(calls.filter((c) => c === 'GET /api/summary')).toHaveLength(2)
  })

  it('the Summary link is in the top bar for a supervisor only', async () => {
    summaryApi({}, supervisor)
    const first = renderAt('/teams')
    expect(await screen.findByRole('link', { name: 'Summary' })).toHaveAttribute('href', '/summary')
    first.unmount()
    vi.unstubAllGlobals()

    summaryApi({}, student)
    renderAt('/teams')
    await screen.findByText('Alpha Student 1')
    expect(screen.queryByRole('link', { name: 'Summary' })).not.toBeInTheDocument()
  })

  it('a student opening /summary sees No access, and the summary is never requested', async () => {
    const calls = summaryApi({ 'GET /api/summary': fail(403, 'FORBIDDEN', 'Only supervisors can view the summary.') }, student)
    renderAt('/summary')
    expect(await screen.findByRole('heading', { name: 'No access' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to My teams' })).toHaveAttribute('href', '/teams')
    expect(calls).not.toContain('GET /api/summary')
  })
})
