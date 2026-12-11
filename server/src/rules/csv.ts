// F-12 (FR-18) CSV writer. STUB so the RED tests fail on assertions; the real
// writer replaces it in the GREEN commit.
export type CsvKind = 'text' | 'number' | 'time'
export type CsvValue = string | number | Date | null | undefined

export function csvCell(value: CsvValue, _kind: CsvKind): string {
  return value === null || value === undefined ? '' : String(value)
}
export function toCsv(lines: string[][]): string {
  return lines.map((l) => l.join(',')).join('\n')
}
