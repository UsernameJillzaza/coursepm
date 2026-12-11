import request from 'supertest'
import app from '../../src/app'
import { prisma } from '../../src/db'
import { cleanupTeams, createTeam } from '../helpers/teams'
import { cleanupUsers, createUser, loginAgent, type TestUser } from '../helpers/users'
import { parseCsv } from '../helpers/csv'

// F-12 GET /api/teams/:teamId/export.csv (FR-18) through the API and the real
// database (contract docs/sprints/sprint-3/F-12-summary-export.md): STS
// TEST-12-05, TEST-12-06, TEST-12-07 (API part) and the ADMIN export row of
// TEST-12-04. Data is inserted directly so deadlines can be in the past.
let a1: TestUser, a2: TestUser, sup1: TestUser, sup2: TestUser, admin: TestUser, thai: TestUser
type Agent = Awaited<ReturnType<typeof loginAgent>>
let asA1: Agent, asSup1: Agent, asSup2: Agent, asAdmin: Agent
let alpha: { id: number; name: string }, gamma: { id: number }, escapes: { id: number; name: string }
const teamIds: number[] = []
const ids = { m1: 0, m2: 0, m3: 0 }

const CLOCK = new Date('2026-12-01T05:30:00.000Z') // 12:30 Bangkok time
const d = (iso: string) => new Date(iso)
const HEADER = [
  'team_id', 'team_name', 'milestone_id', 'milestone_title', 'deadline', 'original_deadline', 'closed_early_at',
  'milestone_state', 'revision', 'submitted_at', 'submitted_by', 'submission_title', 'submission_description',
  'submission_link', 'on_time', 'feedback_at', 'feedback_by', 'feedback_text', 'score', 'score_released',
]

const milestone = (teamId: number, title: string, deadline: Date, maxRevisions = 3) =>
  prisma.milestone.create({ data: { teamId, title, description: 'Export fixture', deadline, maxRevisions, createdById: sup1.id } })
const extend = async (m: { id: number; deadline: Date }, to: Date) => {
  await prisma.deadlineExtension.create({
    data: { milestoneId: m.id, previousDeadline: m.deadline, newDeadline: to, reason: 'Lab outage', grantedById: sup1.id, grantedAt: d('2026-11-20T00:00:00.000Z') },
  })
  await prisma.milestone.update({ where: { id: m.id }, data: { deadline: to } })
}
const revision = (m: { id: number; teamId: number }, n: number, by: TestUser, at: Date, over: { title?: string; description?: string; link?: string } = {}) =>
  prisma.submission.create({
    data: {
      milestoneId: m.id, teamId: m.teamId, revision: n, title: over.title ?? `Work v${n}`, description: over.description ?? '',
      link: over.link ?? `https://example.com/v${n}`, submittedById: by.id, submittedAt: at,
    },
  })
const feedbackOn = (submissionId: number, body: string, at: Date) =>
  prisma.feedback.create({ data: { submissionId, supervisorId: sup1.id, body, createdAt: at } })
const score = (milestoneId: number, value: number, released: boolean) =>
  prisma.milestoneScore.create({
    data: {
      milestoneId, score: value, createdAt: d('2026-11-29T00:00:00.000Z'), updatedAt: d('2026-11-29T00:00:00.000Z'),
      ...(released ? { releasedAt: d('2026-11-30T00:00:00.000Z'), releasedById: sup1.id } : {}),
    },
  })

beforeAll(async () => {
  ;[a1, a2, sup1, sup2, admin, thai] = await Promise.all([
    createUser('STUDENT'), createUser('STUDENT'), createUser('SUPERVISOR'), createUser('SUPERVISOR'), createUser('ADMIN'), createUser('STUDENT'),
  ])
  thai = { ...thai, name: 'นักศึกษา ทดสอบ' }
  await prisma.user.update({ where: { id: thai.id }, data: { name: thai.name } })
  alpha = await createTeam('Team Alpha Export', { members: [a1, a2], supervisors: [sup1] })
  gamma = await createTeam('Team Gamma Export', { supervisors: [sup2] })
  escapes = await createTeam('Team, "Escapes"', { members: [thai], supervisors: [sup1] })
  teamIds.push(alpha.id, gamma.id, escapes.id)

  // M1: revision 1 on time, revision 2 after the original deadline (within an
  // extension), feedback on 1, a released score.
  const m1 = await milestone(alpha.id, 'Proposal', d('2026-11-25T16:59:59.000Z'))
  await extend(m1, d('2026-11-26T10:00:00.000Z')) // still before M2's deadline: rows follow the current deadline
  await feedbackOn((await revision(m1, 1, a1, d('2026-11-25T10:00:00.000Z'), { title: 'Draft', description: 'First try' })).id, 'Good start', d('2026-11-26T03:00:00.000Z'))
  await revision(m1, 2, a2, d('2026-11-26T05:00:00.000Z'))
  await score(m1.id, 85, true)
  // M2: no revision, a released score of 0.
  const m2 = await milestone(alpha.id, 'Interim report', d('2026-11-26T16:59:59.000Z'))
  await score(m2.id, 0, true)
  // M3: its only revision after an extension (late), an unreleased score.
  const m3 = await milestone(alpha.id, 'Final report', d('2026-11-27T16:59:59.000Z'))
  await extend(m3, d('2026-11-29T16:59:59.000Z'))
  await revision(m3, 1, a1, d('2026-11-28T10:00:00.000Z'))
  await score(m3.id, 70, false)
  Object.assign(ids, { m1: m1.id, m2: m2.id, m3: m3.id })

  // TEST-12-07: every dangerous or awkward text, by a student with a Thai name.
  const e = await milestone(escapes.id, '=HYPERLINK("http://x")', d('2026-11-20T16:59:59.000Z'), 5)
  const descs = ['+1', '-2+3', '-5 days', '  =1+1', '=1,2']
  const subs = []
  for (const [i, desc] of descs.entries()) {
    subs.push(await revision(e, i + 1, thai, d(`2026-11-1${i}T10:00:00.000Z`), { description: desc, link: i === 0 ? '@x' : `https://example.com/v${i + 1}` }))
  }
  await feedbackOn(subs[0].id, 'a, "b"\nnext line', d('2026-11-21T00:00:00.000Z'))
  await feedbackOn(subs[1].id, '\tTabbed', d('2026-11-21T00:00:01.000Z'))
  await feedbackOn(subs[2].id, '\rCarriage', d('2026-11-21T00:00:02.000Z'))
  await score(e.id, 0, false)

  ;[asA1, asSup1, asSup2, asAdmin] = await Promise.all([loginAgent(a1), loginAgent(sup1), loginAgent(sup2), loginAgent(admin)])
})

afterAll(async () => {
  vi.useRealTimers()
  const ms = { milestone: { teamId: { in: teamIds } } }
  await prisma.scoreChange.deleteMany({ where: { milestoneScore: ms } })
  await prisma.milestoneScore.deleteMany({ where: ms })
  await prisma.feedback.deleteMany({ where: { submission: { teamId: { in: teamIds } } } })
  await prisma.submission.deleteMany({ where: { teamId: { in: teamIds } } })
  await prisma.deadlineExtension.deleteMany({ where: ms })
  await prisma.milestone.deleteMany({ where: { teamId: { in: teamIds } } })
  await cleanupTeams()
  await cleanupUsers()
  await prisma.$disconnect()
})

// The server clock is fixed for the export only (logins happened in real time,
// so the sessions are still valid at the earlier fixed time).
async function exportAt(agent: Agent | request.Agent, teamId: number | string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(CLOCK)
  try {
    return await agent.get(`/api/teams/${teamId}/export.csv`).buffer(true)
  } finally {
    vi.useRealTimers()
  }
}
const records = (text: string) => {
  expect(text.startsWith('﻿')).toBe(true)
  const [header, ...rows] = parseCsv(text.slice(1))
  expect(header).toEqual(HEADER)
  return rows.map((r) => Object.fromEntries(HEADER.map((h, i) => [h, r[i]])))
}

describe('GET /api/teams/:teamId/export.csv (FR-18)', () => {
  it('TEST-12-05 (AC-12-4): Supervisor 1 gets the documented headers, columns, rows and first-row rule', async () => {
    const res = await exportAt(asSup1, alpha.id)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
    expect(res.headers['content-disposition']).toBe(`attachment; filename="coursepm-team-${alpha.id}-20261201-1230.csv"`)
    expect(res.headers['cache-control']).toBe('no-store')

    const rows = records(res.text)
    expect(rows.map((r) => [r.milestone_id, r.revision])).toEqual([
      [String(ids.m1), '1'], [String(ids.m1), '2'], [String(ids.m2), ''], [String(ids.m3), '1'],
    ])
    expect(rows[0]).toEqual({
      team_id: String(alpha.id), team_name: 'Team Alpha Export', milestone_id: String(ids.m1), milestone_title: 'Proposal',
      deadline: '2026-11-26T17:00:00.000+07:00', original_deadline: '2026-11-25T23:59:59.000+07:00', closed_early_at: '',
      milestone_state: 'SUBMITTED', revision: '1', submitted_at: '2026-11-25T17:00:00.000+07:00', submitted_by: a1.name,
      submission_title: 'Draft', submission_description: 'First try', submission_link: 'https://example.com/v1',
      on_time: 'yes', feedback_at: '2026-11-26T10:00:00.000+07:00', feedback_by: sup1.name, feedback_text: 'Good start',
      score: '85', score_released: 'yes',
    })
    // Second row of M1: its own revision data; on_time / score only on the first row.
    expect(rows[1]).toMatchObject({ revision: '2', submitted_by: a2.name, feedback_at: '', feedback_by: '', feedback_text: '', on_time: '', score: '', score_released: '' })
    // M2: no revision → empty submission and feedback columns, on_time no, its score kept.
    expect(rows[2]).toMatchObject({
      milestone_state: 'OVERDUE', revision: '', submitted_at: '', submitted_by: '', submission_title: '', submission_description: '',
      submission_link: '', on_time: 'no', feedback_at: '', feedback_by: '', feedback_text: '', score: '0', score_released: 'yes',
      deadline: '2026-11-26T23:59:59.000+07:00', original_deadline: '2026-11-26T23:59:59.000+07:00',
    })
    // M3: late via an extension, unreleased score (supervisors see it).
    expect(rows[3]).toMatchObject({ revision: '1', on_time: 'no', score: '70', score_released: 'no', original_deadline: '2026-11-27T23:59:59.000+07:00' })
  })

  it('TEST-12-06 (AC-12-5): out of scope, unknown and malformed IDs 404; a student 403; no session 401; no milestone → header only', async () => {
    const notFound = { error: { code: 'NOT_FOUND', message: 'Team not found.' } }
    for (const id of [alpha.id, 2147483646, 'abc']) {
      const res = await exportAt(asSup2, id)
      expect(res.status).toBe(404)
      expect(res.body).toEqual(notFound)
    }
    const student = await exportAt(asA1, alpha.id)
    expect(student.status).toBe(403)
    expect(student.body).toEqual({ error: { code: 'FORBIDDEN', message: 'Only supervisors can export a team record.' } })

    const anon = await request(app).get(`/api/teams/${alpha.id}/export.csv`)
    expect(anon.status).toBe(401)
    expect(anon.body.error.code).toBe('UNAUTHENTICATED')

    const empty = await exportAt(asSup2, gamma.id)
    expect(empty.status).toBe(200)
    expect(empty.text).toBe(`﻿${HEADER.join(',')}\r\n`)
  })

  it('TEST-12-04 (AC-12-3, export part): an ADMIN gets 404 on an export', async () => {
    const res = await exportAt(asAdmin, alpha.id)
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('NOT_FOUND')
  })

  it('TEST-12-07 (AC-12-6, AC-12-7): awkward text round-trips; formula-like text cells get a leading quote, other cells never', async () => {
    const res = await exportAt(asSup1, escapes.id)
    expect(res.status).toBe(200)
    expect(res.text).toContain(`"'=1,2"`) // guard, then quote
    const rows = records(res.text)
    expect(rows).toHaveLength(5)
    expect(rows[0].team_name).toBe('Team, "Escapes"')
    expect(rows.map((r) => r.milestone_title)).toEqual(Array(5).fill(`'=HYPERLINK("http://x")`))
    expect(rows.map((r) => r.submitted_by)).toEqual(Array(5).fill('นักศึกษา ทดสอบ'))
    expect(rows.map((r) => r.submission_description)).toEqual(["'+1", "'-2+3", "'-5 days", "'  =1+1", "'=1,2"])
    expect(rows[0].submission_link).toBe("'@x")
    expect(rows.slice(0, 3).map((r) => r.feedback_text)).toEqual(['a, "b"\nnext line', "'\tTabbed", "'\rCarriage"])
    // Number, time and empty cells are untouched.
    expect(rows.map((r) => r.revision)).toEqual(['1', '2', '3', '4', '5'])
    expect(rows[0].score).toBe('0')
    expect(rows[1].score).toBe('')
    expect(rows[0].submitted_at).toBe('2026-11-10T17:00:00.000+07:00')
    expect(rows[3].feedback_text).toBe('')
  })
})
