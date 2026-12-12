import { useState } from 'react'
import { SESSION_LOST_EVENT } from '../api'

// F-12 Export CSV (FR-18). A plain link cannot show an API error, so the file
// is fetched with the session cookie (same origin), then saved under the name
// from Content-Disposition. On an error the API message goes to onError, which
// the page shows in the standard alert, so the user never sees raw JSON.
export default function ExportCsvButton({ teamId, onError }: { teamId: number; onError: (message: string | null) => void }) {
  const [busy, setBusy] = useState(false)

  async function onExport() {
    setBusy(true)
    onError(null)
    try {
      const res = await fetch(`/api/teams/${teamId}/export.csv`, { credentials: 'same-origin' })
      if (!res.ok) {
        if (res.status === 401) window.dispatchEvent(new Event(SESSION_LOST_EVENT))
        const data = await res.json().catch(() => null)
        onError(data?.error?.message ?? 'Something went wrong.')
        return
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? `coursepm-team-${teamId}.csv`
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      onError('Could not reach the server.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onExport} disabled={busy}>
      Export CSV
    </button>
  )
}
