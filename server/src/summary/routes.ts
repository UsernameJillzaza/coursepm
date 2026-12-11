import type { Request, Response } from 'express'

// F-12 GET /api/summary (FR-17). STUB: answers an empty summary to everyone
// so the RED tests fail on assertions; replaced in the GREEN commit.
export async function getSummary(_req: Request, res: Response) {
  res.status(200).json({ generatedAt: new Date(), totals: {}, teams: [], overdue: [], awaitingFeedback: [] })
}
