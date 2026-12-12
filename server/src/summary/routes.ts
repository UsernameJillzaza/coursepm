import type { Request, Response } from 'express'
import { prisma } from '../db'
import { teamScopeWhere } from '../access/scope'
import { sendError } from '../http'
import { extensionFields, extensionStats } from '../milestones/routes'
import { deriveMilestoneState } from '../rules/board'
import { poolTotals, summarizeTeam, type SummaryMilestone } from '../rules/summary'

// F-12 GET /api/summary (FR-17). Order: session 401 (requireAuth in app.ts) →
// role 403, checked inline because there is no record to load first. The
// caller's teams come from the F-02 scope helper. A fixed number of batched
// queries, whatever the number of teams or milestones (NFR-08, MAN-12-02):
// teams, milestones, first revisions, latest revisions, extensions.
export async function getSummary(req: Request, res: Response) {
  const user = req.user!
  if (user.role !== 'SUPERVISOR') return sendError(res, 403, 'FORBIDDEN', 'Only supervisors can view the summary.')

  const now = new Date()
  const teams = await prisma.team.findMany({
    where: teamScopeWhere(user),
    orderBy: [{ courseCode: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, courseCode: true },
  })
  const milestones = teams.length
    ? await prisma.milestone.findMany({
        where: { teamId: { in: teams.map((t) => t.id) } },
        orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
        select: { id: true, teamId: true, title: true, deadline: true, closedAt: true },
      })
    : []
  const ids = milestones.map((m) => m.id)
  const [firstRows, latestRows, ext] = await Promise.all([
    ids.length
      ? prisma.submission.findMany({ where: { milestoneId: { in: ids }, revision: 1 }, select: { milestoneId: true, submittedAt: true } })
      : Promise.resolve([]),
    ids.length
      ? prisma.submission.findMany({
          where: { milestoneId: { in: ids } },
          orderBy: [{ milestoneId: 'asc' }, { revision: 'desc' }],
          distinct: ['milestoneId'],
          select: { milestoneId: true, revision: true, submittedAt: true, submittedBy: { select: { id: true, name: true } }, feedback: { select: { id: true } } },
        })
      : Promise.resolve([]),
    extensionStats(ids),
  ])
  const firstAt = new Map(firstRows.map((r) => [r.milestoneId, r.submittedAt]))
  const latestBy = new Map(latestRows.map((r) => [r.milestoneId, r]))
  const teamName = new Map(teams.map((t) => [t.id, t.name]))

  const facts = new Map<number, SummaryMilestone[]>(teams.map((t) => [t.id, []]))
  const overdue: { teamId: number; teamName: string; milestoneId: number; title: string; deadline: Date }[] = []
  const awaitingFeedback: { teamId: number; teamName: string; milestoneId: number; title: string; revision: number; submittedAt: Date; submittedBy: { id: number; name: string } }[] = []
  for (const m of milestones) {
    const l = latestBy.get(m.id)
    const latest = l ? { hasFeedback: Boolean(l.feedback) } : null
    const { originalDeadline } = extensionFields(m.deadline, ext.get(m.id))
    facts.get(m.teamId)!.push({ originalDeadline, deadline: m.deadline, closedAt: m.closedAt, revision1SubmittedAt: firstAt.get(m.id) ?? null, latest })
    const state = deriveMilestoneState({ closedAt: m.closedAt, deadline: m.deadline, latest, now })
    const base = { teamId: m.teamId, teamName: teamName.get(m.teamId)!, milestoneId: m.id, title: m.title }
    if (state === 'OVERDUE') overdue.push({ ...base, deadline: m.deadline })
    if (state === 'SUBMITTED' && l) awaitingFeedback.push({ ...base, revision: l.revision, submittedAt: l.submittedAt, submittedBy: l.submittedBy })
  }
  // overdue is already by deadline, then id (query order); waiting longest first.
  awaitingFeedback.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.milestoneId - b.milestoneId)

  const rows = teams.map((t) => ({ team: t, ...summarizeTeam(facts.get(t.id)!, now) }))
  res.set('Cache-Control', 'no-store')
  res.status(200).json({ generatedAt: now, totals: poolTotals(rows), teams: rows, overdue, awaitingFeedback })
}
