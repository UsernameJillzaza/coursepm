// Minimal RFC 4180 reader for the F-12 export tests (TEST-12-05 … TEST-12-07).
// Records end with CRLF; a field in double quotes may contain commas, CR, LF
// and doubled quotes. A bare LF or CR outside quotes is an error, so the
// test also proves the line endings. The leading UTF-8 BOM must be stripped
// by the caller.
export function parseCsv(text: string): string[][] {
  const records: string[][] = []
  let field = ''
  let record: string[] = []
  let i = 0
  let quoted = false
  while (i < text.length) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue }
      if (c === '"') { quoted = false; i += 1; continue }
      field += c; i += 1; continue
    }
    if (c === '"' && field === '') { quoted = true; i += 1; continue }
    if (c === ',') { record.push(field); field = ''; i += 1; continue }
    if (c === '\r' && text[i + 1] === '\n') { record.push(field); records.push(record); record = []; field = ''; i += 2; continue }
    if (c === '\r' || c === '\n') throw new Error(`bare line break outside quotes at offset ${i}`)
    field += c; i += 1
  }
  if (field !== '' || record.length) throw new Error('the last record does not end with CRLF')
  return records
}
