import { csvCell, toCsv } from '../../src/rules/csv'
import { parseCsv } from '../helpers/csv'

// F-12 CSV writer (contract docs/sprints/sprint-3/F-12-summary-export.md,
// "export.csv response"): STS TEST-12-07, unit part (AC-12-6, AC-12-7).
describe('csvCell (AC-12-6, AC-12-7)', () => {
  it('TEST-12-07a: plain and Thai text are unchanged; empty and null are empty', () => {
    expect(csvCell('plain', 'text')).toBe('plain')
    expect(csvCell('นักศึกษา ทดสอบ', 'text')).toBe('นักศึกษา ทดสอบ')
    expect(csvCell('a-b = c', 'text')).toBe('a-b = c')
    expect(csvCell('', 'text')).toBe('')
    expect(csvCell(null, 'text')).toBe('')
    expect(csvCell(undefined, 'number')).toBe('')
    expect(csvCell(null, 'time')).toBe('')
  })

  it('TEST-12-07b: a comma, a double quote or a line break is quoted, inner quotes doubled (RFC 4180)', () => {
    expect(csvCell('a, "b"\nc', 'text')).toBe('"a, ""b""\nc"')
    expect(csvCell('say "hi"', 'text')).toBe('"say ""hi"""')
  })

  it('TEST-12-07c: text cells that a spreadsheet would read as a formula get a leading quote mark (OWASP)', () => {
    expect(csvCell('=HYPERLINK("http://x")', 'text')).toBe('"\'=HYPERLINK(""http://x"")"')
    expect(csvCell('+1', 'text')).toBe("'+1")
    expect(csvCell('-2+3', 'text')).toBe("'-2+3")
    expect(csvCell('-5 days', 'text')).toBe("'-5 days")
    expect(csvCell('@x', 'text')).toBe("'@x")
    expect(csvCell('  =1+1', 'text')).toBe("'  =1+1")
    expect(csvCell('\tx', 'text')).toBe("'\tx")
    expect(csvCell('\rx', 'text')).toBe('"\'\rx"')
  })

  it('TEST-12-07d: the guard runs before quoting', () => {
    expect(csvCell('=1,2', 'text')).toBe(`"'=1,2"`)
  })

  it('TEST-12-07e: number and time cells are never prefixed; times are ISO 8601 in +07:00', () => {
    expect(csvCell(0, 'number')).toBe('0')
    expect(csvCell(-5, 'number')).toBe('-5')
    expect(csvCell(new Date('2026-11-25T16:59:59.000Z'), 'time')).toBe('2026-11-25T23:59:59.000+07:00')
    expect(csvCell(new Date('2026-12-31T17:00:00.001Z'), 'time')).toBe('2027-01-01T00:00:00.001+07:00')
  })
})

describe('toCsv (AC-12-6)', () => {
  it('TEST-12-07f: starts with the UTF-8 BOM, ends every line with CRLF, and round-trips through an RFC 4180 reader', () => {
    const text = toCsv([
      ['h1', 'h2'].map((h) => csvCell(h, 'text')),
      [csvCell('a, "b"\nc', 'text'), csvCell('นักศึกษา', 'text')],
      [csvCell('=1,2', 'text'), csvCell(3, 'number')],
    ])
    expect(text.startsWith('﻿')).toBe(true)
    expect(text.endsWith('\r\n')).toBe(true)
    expect(parseCsv(text.slice(1))).toEqual([['h1', 'h2'], ['a, "b"\nc', 'นักศึกษา'], ["'=1,2", '3']])
  })
})
