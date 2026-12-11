import request from 'supertest'
import { randomBytes } from 'node:crypto'
import app from '../../src/app'
import { prisma } from '../../src/db'
import { cleanupUsers, createUser, loginAgent, type TestUser } from '../helpers/users'

// F-12 GET /api/summary (FR-17) through the API and the real database
// (contract docs/sprints/sprint-3/F-12-summary-export.md): STS TEST-12-03 and
// TEST-12-04. The ADMIN export row of TEST-12-04 is in export.api.test.ts.
let a1: TestUser, sup1: TestUser, sup2: TestUser, lonely: TestUser, admin: TestUser
type Agent = Awaited<ReturnType<typeof loginAgent>>
let asA1: Agent, asSup2: Agent, asLonely: Agent, asAdmin: Agent
const teamIds: number[] = []

const HOUR = 3_600_000
const at = (h: number) => new Date(Date.now() + h * HOUR)
const t = randomBytes(4).toString('hex')
let beta: { id: number; name: string; courseCode: string }
let gamma: { id: number; name: string; courseCode: string }
let alef: { id: number; name: string; courseCode: string }
const ids = { bOnTime: 0, bLateExt: 0, bOverdue: 0, bClosed: 0, bFuture: 0, gOverdue: 0, gAwaiting: 0, alphaOverdue: 0 }
const when = { bLateExt: new Date(), gAwaiting: new Date(), bOverdue: new Date(), gOverdue: new Date() }

// Course codes are chosen so that the order by course code, then name, differs
// from the order by name alone (Alef would come first by name).
async function team(name: string, courseCode: string, supervisors: TestUser[], members: TestUser[] = []) {
  const row = await prisma.team.create({
    data: {
      name, courseCode,
      members: { create: members.map((u) => ({ userId: u.id })) },
      supervisors: { create: supervisors.map((u) => ({ userId: u.id })) },
    },
  })
  teamIds.push(row.id)
  return row
}
const milestone = (teamId: number, title: string, deadline: Date, closedAt?: Date) =>
  prisma.milestone.create({
    data: { teamId, title, description: 'Summary fixture', deadline, createdById: sup2.id, ...(closedAt ? { closedAt, closedById: sup2.id } : {}) },
  })
const revision = (mm: { id: number; teamId: number }, n: number, submittedAt: Date) =>
  prisma.submission.create({
    data: { milestoneId: mm.id, teamId: mm.teamId, revision: n, title: `Work v${n}`, description: '', link: `https://example.com/v${n}`, submittedById: a1.id, submittedAt },
  })
const feedbackOn = (submissionId: number) => prisma.feedback.create({ data: { submissionId, supervisorId: sup2.id, body: 'Noted' } })

beforeAll(async () => {
  ;[a1, sup1, sup2, lonely, admin] = await Promise.all([
    createUser('STUDENT'), createUser('SUPERVISOR'), createUser('SUPERVISOR'), createUser('SUPERVISOR'), createUser('ADMIN'),
  ])
  beta = await team(`Beta ${t}`, `S${t}-1`, [sup2], [a1])
  gamma = await team(`Gamma ${t}`, `S${t}-1`, [sup2])
  alef = await team(`Alef ${t}`, `S${t}-2`, [sup2])
  const alpha = await team(`Alpha ${t}`, `S${t}-0`, [sup1], [a1])

  // Beta: due 3 (on time, late after an extension, overdue), closed early with
  // no revision (not due), and one in the future (not due).
  const bOnTime = await milestone(beta.id, `B on time ${t}`, at(-48))
  await feedbackOn((await revision(bOnTime, 1, at(-50))).id)
  const bLateExt = await milestone(beta.id, `B late via extension ${t}`, at(-48))
  await prisma.deadlineExtension.create({
    data: { milestoneId: bLateExt.id, previousDeadline: bLateExt.deadline, newDeadline: at(24), reason: 'Lab outage', grantedById: sup2.id, grantedAt: at(-47) },
  })
  await prisma.milestone.update({ where: { id: bLateExt.id }, data: { deadline: at(24) } })
  when.bLateExt = at(-10)
  await revision(bLateExt, 1, when.bLateExt)
  when.bOverdue = at(-24)
  const bOverdue = await milestone(beta.id, `B overdue ${t}`, when.bOverdue)
  const bClosed = await milestone(beta.id, `B closed early ${t}`, at(-5), at(-6))
  const bFuture = await milestone(beta.id, `B future ${t}`, at(72))

  // Gamma: overdue with an earlier deadline than Beta's; revision 2 waiting
  // for feedback, submitted before Beta's waiting revision.
  when.gOverdue = at(-72)
  const gOverdue = await milestone(gamma.id, `G overdue ${t}`, when.gOverdue)
  const gAwaiting = await milestone(gamma.id, `G awaiting ${t}`, at(-96))
  await feedbackOn((await revision(gAwaiting, 1, at(-100))).id)
  when.gAwaiting = at(-20)
  await revision(gAwaiting, 2, when.gAwaiting)

  // Alpha belongs to Supervisor 1 only and must never appear.
  const alphaOverdue = await milestone(alpha.id, `ALPHA SECRET ${t}`, at(-30))

  Object.assign(ids, {
    bOnTime: bOnTime.id, bLateExt: bLateExt.id, bOverdue: bOverdue.id, bClosed: bClosed.id, bFuture: bFuture.id,
    gOverdue: gOverdue.id, gAwaiting: gAwaiting.id, alphaOverdue: alphaOverdue.id,
  })
  ;[asA1, asSup2, asLonely, asAdmin] = await Promise.all([loginAgent(a1), loginAgent(sup2), loginAgent(lonely), loginAgent(admin)])
})

afterAll(async () => {
  const ms = { milestone: { teamId: { in: teamIds } } }
  await prisma.feedback.deleteMany({ where: { submission: { teamId: { in: teamIds } } } })
  await prisma.submission.deleteMany({ where: { teamId: { in: teamIds } } })
  await prisma.deadlineExtension.deleteMany({ where: ms })
  await prisma.milestone.deleteMany({ where: { teamId: { in: teamIds } } })
  await prisma.team.deleteMany({ where: { id: { in: teamIds } } })
  await cleanupUsers()
  await prisma.$disconnect()
})

const EMPTY_TOTALS = { milestones: 0, due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 }

describe('GET /api/summary (FR-17)', () => {
  it('TEST-12-03 (AC-12-2): Supervisor 2 gets the expected numbers, order and lists, and no Alpha data', async () => {
    const start = Date.now()
    const res = await asSup2.get('/api/summary')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(new Date(res.body.generatedAt).getTime()).toBeGreaterThanOrEqual(start)

    expect(res.body.teams).toEqual([
      { team: { id: beta.id, name: beta.name, courseCode: beta.courseCode }, milestones: 5, due: 3, onTime: 1, onTimeRate: 0.3333, overdue: 1, awaitingFeedback: 1 },
      { team: { id: gamma.id, name: gamma.name, courseCode: gamma.courseCode }, milestones: 2, due: 2, onTime: 1, onTimeRate: 0.5, overdue: 1, awaitingFeedback: 1 },
      { team: { id: alef.id, name: alef.name, courseCode: alef.courseCode }, milestones: 0, due: 0, onTime: 0, onTimeRate: null, overdue: 0, awaitingFeedback: 0 },
    ])
    // Pooled: 2 on time of 5 due = 0.4 (the average of 0.3333 and 0.5 would differ).
    expect(res.body.totals).toEqual({ milestones: 7, due: 5, onTime: 2, onTimeRate: 0.4, overdue: 2, awaitingFeedback: 2 })

    expect(res.body.overdue).toEqual([
      { teamId: gamma.id, teamName: gamma.name, milestoneId: ids.gOverdue, title: `G overdue ${t}`, deadline: when.gOverdue.toISOString() },
      { teamId: beta.id, teamName: beta.name, milestoneId: ids.bOverdue, title: `B overdue ${t}`, deadline: when.bOverdue.toISOString() },
    ])
    expect(res.body.awaitingFeedback).toEqual([
      { teamId: gamma.id, teamName: gamma.name, milestoneId: ids.gAwaiting, title: `G awaiting ${t}`, revision: 2, submittedAt: when.gAwaiting.toISOString(), submittedBy: { id: a1.id, name: a1.name } },
      { teamId: beta.id, teamName: beta.name, milestoneId: ids.bLateExt, title: `B late via extension ${t}`, revision: 1, submittedAt: when.bLateExt.toISOString(), submittedBy: { id: a1.id, name: a1.name } },
    ])

    const body = JSON.stringify(res.body)
    expect(body).not.toContain('ALPHA SECRET')
    expect(body).not.toContain(`Alpha ${t}`)
    expect(body).not.toContain(`"milestoneId":${ids.alphaOverdue},`)
  })

  it('TEST-12-04 (AC-12-3): Student 403, ADMIN 403, supervisor with no team 200 empty, no session 401', async () => {
    const forbidden = { error: { code: 'FORBIDDEN', message: 'Only supervisors can view the summary.' } }
    const student = await asA1.get('/api/summary')
    expect(student.status).toBe(403)
    expect(student.body).toEqual(forbidden)

    const asAdminRes = await asAdmin.get('/api/summary')
    expect(asAdminRes.status).toBe(403)
    expect(asAdminRes.body).toEqual(forbidden)

    const empty = await asLonely.get('/api/summary')
    expect(empty.status).toBe(200)
    expect(empty.body).toMatchObject({ teams: [], totals: EMPTY_TOTALS, overdue: [], awaitingFeedback: [] })

    const anon = await request(app).get('/api/summary')
    expect(anon.status).toBe(401)
    expect(anon.body.error.code).toBe('UNAUTHENTICATED')
  })
})

// MAN-12-02, automated: the summary uses a fixed number of database calls,
// whatever the number of teams and milestones (no query per team or
// milestone, NFR-08). Every Prisma delegate method the request path can use is
// counted, including the session lookup.
describe('GET /api/summary query count (MAN-12-02)', () => {
  const METHODS = {
    session: ['findUnique'], team: ['findMany', 'findFirst'], milestone: ['findMany', 'findFirst'],
    submission: ['findMany', 'groupBy', 'findFirst'], feedback: ['findMany'], deadlineExtension: ['findMany', 'groupBy'],
  } as const
  async function countCalls(agent: Agent) {
    const spies = Object.entries(METHODS).flatMap(([model, methods]) =>
      methods.map((m) => vi.spyOn((prisma as unknown as Record<string, Record<string, () => unknown>>)[model], m)))
    try {
      const res = await agent.get('/api/summary')
      expect(res.status).toBe(200)
      return spies.reduce((n, s) => n + s.mock.calls.length, 0)
    } finally {
      spies.forEach((s) => s.mockRestore())
    }
  }

  it('MAN-12-02: one team with one milestone and three teams with seven milestones use the same number of calls', async () => {
    const solo = await createUser('SUPERVISOR')
    const one = await team(`Solo ${t}`, `S${t}-9`, [solo])
    const mm = await prisma.milestone.create({ data: { teamId: one.id, title: `Solo m ${t}`, description: 'x', deadline: at(-5), createdById: solo.id } })
    await revision(mm, 1, at(-6))
    const asSolo = await loginAgent(solo)

    const small = await countCalls(asSolo)
    const large = await countCalls(asSup2)
    expect(large).toBe(small)
    expect(small).toBe(6) // session, teams, milestones, first revisions, latest revisions, extensions
  })
})
