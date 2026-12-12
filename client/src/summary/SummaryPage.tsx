import { Link } from 'react-router-dom'
import { Empty, ErrorAlert, Loading } from '../components/States'
import { useApi } from '../components/useApi'
import { bangkokTime } from '../milestones/types'
import type { Summary, SummaryNumbers } from './types'

// F-12 summary page (FR-17): one row per assigned team plus a pooled totals
// row, then the overdue and waiting-for-feedback lists. Every number comes
// from GET /api/summary; the page only formats it. Reached through
// RequireRole (supervisors only); the API answers 403 to anyone else.
export function percent(rate: number | null): string {
  // Whole percent, rounded half up (0.125 → "13 %"); "—" when nothing is due.
  // The API rate has 4 decimals, so rate × 10 000 is a whole number once
  // rounded; dividing that by 100 lands exactly on .5 where it should
  // (0.285 × 100 alone is 28.4999… in floating point).
  return rate === null ? '—' : `${Math.round(Math.round(rate * 10_000) / 100)} %`
}

export default function SummaryPage() {
  const { data, error, loading, reload } = useApi<Summary>('/summary')

  if (loading) return <main className="container"><Loading /></main>
  if (error || !data) return <main className="container"><ErrorAlert message={error?.message ?? 'Error'} onRetry={reload} /></main>

  return (
    <main className="container">
      <h1 className="h4">Summary of my teams</h1>
      {data.teams.length === 0 ? (
        <Empty message="You are not assigned to any team." />
      ) : (
        <>
          <div className="table-responsive mb-4">
            <table className="table table-sm align-middle">
              <thead>
                <tr>
                  <th scope="col">Team</th>
                  <th scope="col" className="text-end">Milestones</th>
                  <th scope="col" className="text-end">Due</th>
                  <th scope="col" className="text-end">On-time rate</th>
                  <th scope="col" className="text-end">Overdue</th>
                  <th scope="col" className="text-end">Awaiting feedback</th>
                </tr>
              </thead>
              <tbody>
                {data.teams.map((r) => (
                  <tr key={r.team.id}>
                    <th scope="row"><Link to={`/teams/${r.team.id}`}>{r.team.name}</Link></th>
                    <Numbers n={r} teamId={r.team.id} />
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="fw-semibold">
                  <th scope="row">All teams</th>
                  <Numbers n={data.totals} />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="row g-4">
            <section className="col-md-6" aria-labelledby="overdue-heading">
              <h2 className="h6" id="overdue-heading">Overdue milestones</h2>
              {data.overdue.length === 0 ? (
                <p className="text-body-secondary small">No overdue milestones.</p>
              ) : (
                <ul className="list-group">
                  {data.overdue.map((o) => (
                    <li className="list-group-item" key={o.milestoneId}>
                      <Link to={`/milestones/${o.milestoneId}`}>{o.title}</Link>
                      <div className="small text-body-secondary">{`${o.teamName} · deadline ${bangkokTime(o.deadline)}`}</div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="col-md-6" aria-labelledby="waiting-heading">
              <h2 className="h6" id="waiting-heading">Waiting for feedback</h2>
              {data.awaitingFeedback.length === 0 ? (
                <p className="text-body-secondary small">Nothing is waiting for feedback.</p>
              ) : (
                <ul className="list-group">
                  {data.awaitingFeedback.map((w) => (
                    <li className="list-group-item" key={w.milestoneId}>
                      <Link to={`/milestones/${w.milestoneId}`}>{w.title}</Link>
                      <div className="small text-body-secondary">
                        {`${w.teamName} · revision ${w.revision} by ${w.submittedBy.name}, waiting since ${bangkokTime(w.submittedAt)}`}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </main>
  )
}

// A non-zero overdue / awaiting count of a team links to its board filtered to
// that F-10 state; zero counts and the totals row (no teamId) are plain text.
function Numbers({ n, teamId }: { n: SummaryNumbers; teamId?: number }) {
  const drill = (count: number, state: 'OVERDUE' | 'SUBMITTED') =>
    teamId !== undefined && count > 0 ? <Link to={`/teams/${teamId}/board?state=${state}`}>{count}</Link> : count
  return (
    <>
      <td className="text-end">{n.milestones}</td>
      <td className="text-end">{n.due}</td>
      <td className="text-end">{percent(n.onTimeRate)}</td>
      <td className="text-end">{drill(n.overdue, 'OVERDUE')}</td>
      <td className="text-end">{drill(n.awaitingFeedback, 'SUBMITTED')}</td>
    </>
  )
}
