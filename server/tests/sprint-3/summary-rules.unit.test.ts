import { isDue, isOnTime, poolTotals, summarizeTeam, type SummaryMilestone } from '../../src/rules/summary'

// F-12 summary rules (contract docs/sprints/sprint-3/F-12-summary-export.md,
// "Definitions"): STS TEST-12-01 and TEST-12-02. Pure functions, no database.
const O = new Date('2026-11-25T16:59:59.000Z') // an original deadline (23:59:59 ICT)
const ms = (d: Date, n: number) => new Date(d.getTime() + n)
const HOUR = 3_600_000

function m(over: Partial<SummaryMilestone> = {}): SummaryMilestone {
  return { originalDeadline: O, deadline: O, closedAt: null, revision1SubmittedAt: null, latest: null, ...over }
}

describe('isOnTime / isDue (AC-12-1)', () => {
  it('TEST-12-01a: revision 1 exactly at the original deadline is on time, 1 ms later is late', () => {
    expect(isOnTime(m({ revision1SubmittedAt: O, latest: { hasFeedback: false } }))).toBe(true)
    expect(isOnTime(m({ revision1SubmittedAt: ms(O, 1), latest: { hasFeedback: false } }))).toBe(false)
  })

  it('TEST-12-01b: work accepted only because of an extension is late', () => {
    const extended = ms(O, 48 * HOUR)
    expect(isOnTime(m({ deadline: extended, revision1SubmittedAt: ms(O, 24 * HOUR), latest: { hasFeedback: false } }))).toBe(false)
  })

  it('TEST-12-01c: no revision is never on time', () => {
    expect(isOnTime(m())).toBe(false)
  })

  it('TEST-12-01d: due only after the original deadline (inclusive deadline, D-05)', () => {
    expect(isDue(m(), O)).toBe(false)
    expect(isDue(m(), ms(O, 1))).toBe(true)
  })

  it('TEST-12-01e: a milestone closed early with no revision is never due', () => {
    expect(isDue(m({ closedAt: ms(O, -HOUR) }), ms(O, 10 * HOUR))).toBe(false)
  })

  it('TEST-12-01f: extended, nothing submitted, now past the original but before the new deadline → due and not on time', () => {
    const x = m({ deadline: ms(O, 48 * HOUR) })
    const now = ms(O, HOUR)
    expect(isDue(x, now)).toBe(true)
    expect(isOnTime(x)).toBe(false)
  })

  it('TEST-12-01g: closed early with revision 1 at the original deadline, now past it → due and on time', () => {
    const x = m({ closedAt: ms(O, -HOUR), revision1SubmittedAt: O, latest: { hasFeedback: false } })
    expect(isDue(x, ms(O, HOUR))).toBe(true)
    expect(isOnTime(x)).toBe(true)
  })
})

describe('summarizeTeam / poolTotals (AC-12-1)', () => {
  const now = ms(O, 10 * HOUR)

  it('TEST-12-02a: no due milestone → onTimeRate null', () => {
    const s = summarizeTeam([m({ originalDeadline: ms(now, HOUR), deadline: ms(now, HOUR) })], now)
    expect(s).toEqual({ milestones: 1, due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 })
    expect(summarizeTeam([], now).onTimeRate).toBeNull()
  })

  it('TEST-12-02b: 3 due, 2 on time → 0.6667 (half up, 4 decimals)', () => {
    const s = summarizeTeam([
      m({ revision1SubmittedAt: ms(O, -HOUR), latest: { hasFeedback: true } }),
      m({ revision1SubmittedAt: O, latest: { hasFeedback: true } }),
      m({ revision1SubmittedAt: ms(O, 1), latest: { hasFeedback: true } }),
    ], now)
    expect(s).toMatchObject({ milestones: 3, due: 3, onTime: 2, onTimeRate: 0.6667, overdue: 0, awaitingFeedback: 0 })
  })

  it('TEST-12-02c: one overdue and one awaiting feedback are counted with the F-10 states', () => {
    const s = summarizeTeam([
      m(), // no revision, past the deadline → OVERDUE
      m({ revision1SubmittedAt: ms(O, -HOUR), latest: { hasFeedback: false } }), // SUBMITTED
    ], now)
    expect(s).toMatchObject({ due: 2, onTime: 1, onTimeRate: 0.5, overdue: 1, awaitingFeedback: 1 })
  })

  it('TEST-12-02d: a milestone closed early with an unanswered revision is counted in neither list', () => {
    const s = summarizeTeam([m({ closedAt: ms(O, -HOUR), revision1SubmittedAt: ms(O, -2 * HOUR), latest: { hasFeedback: false } })], now)
    expect(s).toMatchObject({ due: 1, onTime: 1, overdue: 0, awaitingFeedback: 0 })
  })

  it('TEST-12-02e: extended with no revision → due, not on time, and in neither list', () => {
    const s = summarizeTeam([m({ deadline: ms(now, 24 * HOUR) })], now)
    expect(s).toEqual({ milestones: 1, due: 1, onTime: 0, onTimeRate: 0, overdue: 0, awaitingFeedback: 0 })
  })

  it('TEST-12-02f: totals are pooled (1/2 and 1/1 → 0.6667, not the 0.75 average)', () => {
    const a = { milestones: 2, due: 2, onTime: 1, onTimeRate: 0.5, overdue: 1, awaitingFeedback: 0 }
    const b = { milestones: 4, due: 1, onTime: 1, onTimeRate: 1, overdue: 0, awaitingFeedback: 2 }
    expect(poolTotals([a, b])).toEqual({ milestones: 6, due: 3, onTime: 2, onTimeRate: 0.6667, overdue: 1, awaitingFeedback: 2 })
    expect(poolTotals([])).toEqual({ milestones: 0, due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 })
  })
})
