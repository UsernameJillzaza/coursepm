import type { Request, Response } from 'express'
import { prisma } from '../db'
import { loadTeamForUser } from '../access/scope'
import { parseId, sendError } from '../http'
import { extensionFields, extensionStats } from '../milestones/routes'
import { deriveMilestoneState } from '../rules/board'
import { csvCell, toCsv, type CsvKind, type CsvValue } from '../rules/csv'
import { isDue, isOnTime } from '../rules/summary'

// The 20 columns, in order, with the kind that decides the injection guard.
const COLUMNS: [string, CsvKind][] = [
  ['team_id', 'number'], ['team_name', 'text'], ['milestone_id', 'number'], ['milestone_title', 'text'],
  ['deadline', 'time'], ['original_deadline', 'time'], ['closed_early_at', 'time'], ['milestone_state', 'text'],
  ['revision', 'number'], ['submitted_at', 'time'], ['submitted_by', 'text'], ['submission_title', 'text'],
  ['submission_description', 'text'], ['submission_link', 'text'], ['on_time', 'text'], ['feedback_at', 'time'],
  ['feedback_by', 'text'], ['feedback_text', 'text'], ['score', 'number'], ['score_released', 'text'],
]

// "20261201-1230" in Bangkok time, for the download's file name.
function bangkokStamp(date: Date): string {
  const b = new Date(date.getTime() + 7 * 3_600_000).toISOString()
  return `${b.slice(0, 10).replace(/-/g, '')}-${b.slice(11, 13)}${b.slice(14, 16)}`
}

// F-12 GET /api/teams/:teamId/export.csv (FR-18). Order: session 401
// (teamsRouter) → scope 404 (an ADMIN's scope matches no team, F-09) → role
// 403. One row per revision; a milestone without revisions gets one row.
// on_time / score / score_released only on each milestone's first row.
// Supervisors see unreleased scores too (BR-12 limits students only).
// A fixed number of queries: team, milestones, revisions, extensions, scores.
export async function exportTeamCsv(req: Request, res: Response) {
  const teamId = parseId(req.params.teamId)
  const team = teamId ? await loadTeamForUser(req.user!, teamId) : null
  if (!team) return sendError(res, 404, 'NOT_FOUND', 'Team not found.')
  if (req.user!.role !== 'SUPERVISOR') return sendError(res, 403, 'FORBIDDEN', 'Only supervisors can export a team record.')

  const now = new Date()
  const milestones = await prisma.milestone.findMany({
    where: { teamId: team.id },
    orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
    select: { id: true, title: true, deadline: true, closedAt: true },
  })
  const ids = milestones.map((m) => m.id)
  const [revisions, ext, scores] = await Promise.all([
    ids.length
      ? prisma.submission.findMany({
          where: { milestoneId: { in: ids } },
          orderBy: [{ milestoneId: 'asc' }, { revision: 'asc' }],
          select: {
            milestoneId: true, revision: true, submittedAt: true, title: true, description: true, link: true,
            submittedBy: { select: { name: true } },
            feedback: { select: { createdAt: true, body: true, supervisor: { select: { name: true } } } },
          },
        })
      : Promise.resolve([]),
    extensionStats(ids),
    ids.length ? prisma.milestoneScore.findMany({ where: { milestoneId: { in: ids } }, select: { milestoneId: true, score: true, releasedAt: true } }) : Promise.resolve([]),
  ])
  const revsBy = new Map<number, typeof revisions>()
  for (const r of revisions) revsBy.set(r.milestoneId, [...(revsBy.get(r.milestoneId) ?? []), r])
  const scoreBy = new Map(scores.map((s) => [s.milestoneId, s]))

  const lines: string[][] = [COLUMNS.map(([name]) => csvCell(name, 'text'))]
  for (const m of milestones) {
    const revs = revsBy.get(m.id) ?? []
    const last = revs[revs.length - 1]
    const latest = last ? { hasFeedback: Boolean(last.feedback) } : null
    const { originalDeadline } = extensionFields(m.deadline, ext.get(m.id))
    const facts = { originalDeadline, deadline: m.deadline, closedAt: m.closedAt, revision1SubmittedAt: revs[0]?.submittedAt ?? null, latest }
    const state = deriveMilestoneState({ closedAt: m.closedAt, deadline: m.deadline, latest, now })
    const onTime = isDue(facts, now) ? (isOnTime(facts) ? 'yes' : 'no') : ''
    const s = scoreBy.get(m.id)

    const rows = revs.length ? revs : [null]
    rows.forEach((r, i) => {
      const first = i === 0
      const values: CsvValue[] = [
        team.id, team.name, m.id, m.title, m.deadline, originalDeadline, m.closedAt, state,
        r?.revision, r?.submittedAt, r?.submittedBy.name, r?.title, r?.description, r?.link,
        first ? onTime : '', r?.feedback?.createdAt, r?.feedback?.supervisor.name, r?.feedback?.body,
        first && s ? s.score : null, first && s ? (s.releasedAt ? 'yes' : 'no') : '',
      ]
      lines.push(values.map((v, c) => csvCell(v, COLUMNS[c][1])))
    })
  }

  res.set('Content-Type', 'text/csv; charset=utf-8')
  res.set('Content-Disposition', `attachment; filename="coursepm-team-${team.id}-${bangkokStamp(now)}.csv"`)
  res.set('Cache-Control', 'no-store')
  res.status(200).send(toCsv(lines))
}
