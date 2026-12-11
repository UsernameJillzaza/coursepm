// F-12 (FR-17) summary rules. STUB so the RED tests fail on assertions, not
// on a missing module; the real rules replace it in the GREEN commit.
import type { LatestRevisionFact } from './board'

export type SummaryMilestone = {
  originalDeadline: Date
  deadline: Date
  closedAt: Date | null
  revision1SubmittedAt: Date | null
  latest: LatestRevisionFact
}
export type TeamSummary = { milestones: number; due: number; onTime: number; onTimeRate: number | null; overdue: number; awaitingFeedback: number }

export function isDue(_m: SummaryMilestone, _now: Date): boolean {
  return false
}
export function isOnTime(_m: SummaryMilestone): boolean {
  return false
}
export function summarizeTeam(milestones: SummaryMilestone[], _now: Date): TeamSummary {
  return { milestones: milestones.length, due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 }
}
export function poolTotals(_teams: TeamSummary[]): TeamSummary {
  return { milestones: 0, due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 }
}
