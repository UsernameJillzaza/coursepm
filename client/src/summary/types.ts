// F-12 GET /api/summary response (contract docs/sprints/sprint-3/F-12-summary-export.md, API).
export type SummaryNumbers = { milestones: number; due: number; onTime: number; onTimeRate: number | null; overdue: number; awaitingFeedback: number }
export type SummaryTeamRow = SummaryNumbers & { team: { id: number; name: string; courseCode: string } }
export type OverdueItem = { teamId: number; teamName: string; milestoneId: number; title: string; deadline: string }
export type AwaitingItem = {
  teamId: number; teamName: string; milestoneId: number; title: string; revision: number
  submittedAt: string; submittedBy: { id: number; name: string }
}
export type Summary = { generatedAt: string; totals: SummaryNumbers; teams: SummaryTeamRow[]; overdue: OverdueItem[]; awaitingFeedback: AwaitingItem[] }
