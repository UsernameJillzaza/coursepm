import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { login, logout, shot } from '../helpers'

// F-12 journey (contract docs/sprints/sprint-3/F-12-summary-export.md):
// TEST-12-E2E, plus MAN-12-01 (AC-12-8, phone-width table) recorded with a
// screenshot. Supervisor 2 opens the summary; Supervisor 1 exports Team Alpha
// as CSV; A1 cannot open the summary in the UI, and the API answers 403.
// Reads the seeded development database; it creates nothing.
const SHOTS_SPRINT_3 = path.join(__dirname, '..', '..', 'artifacts', 'sprint-3', 'screenshots')

test('TEST-12-E2E: summary for a supervisor, CSV export, and no access for a student', async ({ page }) => {
  fs.mkdirSync(SHOTS_SPRINT_3, { recursive: true })

  // 1. Supervisor 2 opens the summary from the top bar.
  await login(page, 'supervisor2@coursepm.test')
  await page.getByRole('link', { name: 'Summary' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Summary of my teams' })).toBeVisible()
  await expect(page.getByRole('row', { name: /^Team Beta/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /^All teams/ })).toBeVisible()
  await shot(page, '12-01-supervisor-summary', SHOTS_SPRINT_3)

  // MAN-12-01: at 375 px the table scrolls inside its container; the page does not.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.reload()
  await expect(page.getByRole('table')).toBeVisible()
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
  }))
  expect(widths.page).toBeLessThanOrEqual(widths.viewport)
  await shot(page, '12-02-summary-375px', SHOTS_SPRINT_3)
  await page.setViewportSize({ width: 1280, height: 800 })
  await logout(page)

  // 2. Supervisor 1 exports Team Alpha; the saved file is the documented CSV.
  await login(page, 'supervisor1@coursepm.test')
  await page.getByRole('link', { name: 'Team Alpha' }).click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()])
  expect(download.suggestedFilename()).toMatch(/^coursepm-team-\d+-\d{8}-\d{4}\.csv$/)
  const text = fs.readFileSync(await download.path(), 'utf8')
  expect(text.startsWith('﻿team_id,team_name,milestone_id,milestone_title,')).toBe(true)
  expect(text).toContain('\r\n')
  await download.saveAs(path.join(SHOTS_SPRINT_3, '12-03-team-alpha-export.csv'))
  await shot(page, '12-03-supervisor-export-button', SHOTS_SPRINT_3)
  await logout(page)

  // 3. A1: no Summary link, /summary shows No access, and the API answers 403.
  await login(page, 'alpha1@coursepm.test')
  await expect(page.getByRole('link', { name: 'Summary' })).toHaveCount(0)
  await page.goto('/summary')
  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible()
  const api = await page.request.get('/api/summary')
  expect(api.status()).toBe(403)
  expect(await api.json()).toEqual({ error: { code: 'FORBIDDEN', message: 'Only supervisors can view the summary.' } })
  await shot(page, '12-04-student-no-access', SHOTS_SPRINT_3)
})
