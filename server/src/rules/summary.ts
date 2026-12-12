// F-12 (FR-17) summary rules: pure functions, so the numbers have exactly one
// definition (contract docs/sprints/sprint-3/F-12-summary-export.md,
// "Definitions"). `now` is taken once per request by the caller.
import { deriveMilestoneState, type LatestRevisionFact } from './board'

export type SummaryMilestone = {
  originalDeadline: Date // F-08: the deadline before any extension
  deadline: Date // current, possibly extended
  closedAt: Date | null
  revision1SubmittedAt: Date | null // null exactly when there is no revision
  latest: LatestRevisionFact
}
export type TeamSummary = { milestones: number; due: number; onTime: number; onTimeRate: number | null; overdue: number; awaitingFeedback: number }

// Due once the ORIGINAL deadline has passed (inclusive, D-05). A milestone
// closed early with no revision was cancelled by the supervisor: never due.
export function isDue(m: SummaryMilestone, now: Date): boolean {
  if (m.closedAt && m.revision1SubmittedAt === null) return false
  return now.getTime() > m.originalDeadline.getTime()
}

// Revision 1 at or before the original deadline. An extension allows late work
// (D-06) but does not make it on time.
export function isOnTime(m: SummaryMilestone): boolean {
  return m.revision1SubmittedAt !== null && m.revision1SubmittedAt.getTime() <= m.originalDeadline.getTime()
}

// on-time ÷ due, rounded half up to 4 decimals; null when nothing is due.
export function rate(onTime: number, due: number): number | null {
  return due === 0 ? null : Math.round((onTime / due) * 10_000) / 10_000
}

// Overdue and awaiting feedback are the F-10 OVERDUE and SUBMITTED states.
export function summarizeTeam(milestones: SummaryMilestone[], now: Date): TeamSummary {
  let due = 0, onTime = 0, overdue = 0, awaitingFeedback = 0
  for (const m of milestones) {
    if (isDue(m, now)) {
      due += 1
      if (isOnTime(m)) onTime += 1
    }
    const state = deriveMilestoneState({ closedAt: m.closedAt, deadline: m.deadline, latest: m.latest, now })
    if (state === 'OVERDUE') overdue += 1
    if (state === 'SUBMITTED') awaitingFeedback += 1
  }
  return { milestones: milestones.length, due, onTime, onTimeRate: rate(onTime, due), overdue, awaitingFeedback }
}

// The totals row is pooled (sum of on-time ÷ sum of due), not an average of
// the team rates.
export function poolTotals(teams: TeamSummary[]): TeamSummary {
  const sum = (k: 'milestones' | 'due' | 'onTime' | 'overdue' | 'awaitingFeedback') => teams.reduce((n, t) => n + t[k], 0)
  const due = sum('due'), onTime = sum('onTime')
  return { milestones: sum('milestones'), due, onTime, onTimeRate: rate(onTime, due), overdue: sum('overdue'), awaitingFeedback: sum('awaitingFeedback') }
}
