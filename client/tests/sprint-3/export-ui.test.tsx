import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../../src/App'

// F-12 Export CSV button on the team page (contract
// docs/sprints/sprint-3/F-12-summary-export.md, AC-12-8): STS TEST-UI-12,
// export part. fetch is stubbed by hand because the download needs response
// headers (Content-Disposition) that the shared fakeApi does not set.
const student = { id: 3, name: 'Alpha Student 1', email: 'alpha1@coursepm.test', role: 'STUDENT' }
const supervisor = { id: 1, name: 'Dr. Supervisor One', email: 'supervisor1@coursepm.test', role: 'SUPERVISOR' }
const team = { id: 1, name: 'Team Alpha', courseCode: 'CPE334-DEMO', members: [], supervisors: [] }
const FILE = 'coursepm-team-1-20261212-1030.csv'

type Reply = () => Promise<Response>
function stubFetch(user: object, exportReply: Reply) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    calls.push(url)
    if (url === '/api/auth/me') return Promise.resolve(Response.json({ user }))
    if (url === '/api/teams/1') return Promise.resolve(Response.json({ team }))
    if (url === '/api/teams/1/milestones') return Promise.resolve(Response.json({ items: [] }))
    if (url === '/api/teams/1/export.csv') return exportReply()
    return Promise.resolve(Response.json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, { status: 404 }))
  }))
  return calls
}
const csvReply: Reply = () => Promise.resolve(new Response('﻿team_id\r\n', {
  status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${FILE}"` },
}))

let saved: { href: string; download: string }[]
beforeEach(() => {
  saved = []
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:csv'), revokeObjectURL: vi.fn() }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ href: this.getAttribute('href') ?? '', download: this.download })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderTeam() {
  return render(
    <MemoryRouter initialEntries={['/teams/1']}>
      <App />
    </MemoryRouter>,
  )
}

describe('TEST-UI-12 (AC-12-8): Export CSV', () => {
  it('a supervisor sees Export CSV next to Progress board; a 200 saves the file under the server name', async () => {
    const calls = stubFetch(supervisor, csvReply)
    renderTeam()
    const button = await screen.findByRole('button', { name: 'Export CSV' })
    expect(screen.getByRole('link', { name: 'Progress board' }).parentElement).toBe(button.parentElement)
    await userEvent.click(button)
    await waitFor(() => expect(saved).toEqual([{ href: 'blob:csv', download: FILE }]))
    expect(calls).toContain('/api/teams/1/export.csv')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('the button is disabled while the download is running', async () => {
    let finish!: (r: Response) => void
    stubFetch(supervisor, () => new Promise<Response>((resolve) => { finish = resolve }))
    renderTeam()
    const button = await screen.findByRole('button', { name: 'Export CSV' })
    await userEvent.click(button)
    expect(button).toBeDisabled()
    finish(await csvReply())
    await waitFor(() => expect(button).toBeEnabled())
  })

  it('an error shows the API message in the standard alert and saves nothing', async () => {
    stubFetch(supervisor, () => Promise.resolve(Response.json(
      { error: { code: 'FORBIDDEN', message: 'Only supervisors can export a team record.' } }, { status: 403 },
    )))
    renderTeam()
    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Only supervisors can export a team record.')
    expect(saved).toEqual([])
    expect(within(alert).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('a student does not see the button (the API still answers 403)', async () => {
    stubFetch(student, csvReply)
    renderTeam()
    expect(await screen.findByRole('heading', { level: 1, name: 'Team Alpha' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument()
  })
})
