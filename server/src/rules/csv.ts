// F-12 (FR-18) CSV writer (contract docs/sprints/sprint-3/F-12-summary-export.md,
// "export.csv response"). RFC 4180 output with a UTF-8 BOM and CRLF, plus the
// OWASP CSV-injection guard, which is decided by the column's kind, never by
// the content: only text cells can be prefixed.
export type CsvKind = 'text' | 'number' | 'time'
export type CsvValue = string | number | Date | null | undefined

const BANGKOK_OFFSET_MS = 7 * 3_600_000

// ISO 8601 in Asia/Bangkok (no DST, fixed +07:00), with milliseconds, so a
// value at the inclusive deadline (D-05) can be told apart from 1 ms later.
export function bangkokIso(date: Date): string {
  return new Date(date.getTime() + BANGKOK_OFFSET_MS).toISOString().replace('Z', '+07:00')
}

// A spreadsheet may read text starting with = + - @ (also after leading blanks)
// or with a tab or CR as a formula; a leading ' makes it plain text.
const FORMULA_START = /^(?:[\t\r]|\s*[=+\-@])/

export function csvCell(value: CsvValue, kind: CsvKind): string {
  if (value === null || value === undefined || value === '') return ''
  if (kind === 'number') return String(value)
  if (kind === 'time') return bangkokIso(value instanceof Date ? value : new Date(value))
  let text = String(value)
  if (FORMULA_START.test(text)) text = `'${text}` // guard first …
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text // … then quote
}

// Cells must already be written with csvCell. Every record, the last one
// included, ends with CRLF.
export function toCsv(lines: string[][]): string {
  return '﻿' + lines.map((cells) => cells.join(',') + '\r\n').join('')
}
