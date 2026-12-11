import type { Request, Response } from 'express'

// F-12 GET /api/teams/:teamId/export.csv (FR-18). STUB: answers an empty file
// to everyone so the RED tests fail on assertions; replaced in the GREEN commit.
export async function exportTeamCsv(_req: Request, res: Response) {
  res.status(200).type('text/plain').send('')
}
