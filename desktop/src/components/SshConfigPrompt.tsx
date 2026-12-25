import { useCallback, useEffect, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { Button, Input } from "ui"
import type { DiscoveredHost } from "../types"

type Row = {
  options: DiscoveredHost[]
  index: number
  checked: boolean
  username: string
}

export function SshConfigPrompt({ onImported }: { onImported: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef(0)

  const refresh = useCallback(async () => {
    const id = ++request.current
    const groups = await invoke<DiscoveredHost[][]>("get_pending_ssh_hosts")
    if (id !== request.current) return
    setRows(previous => {
      const existing = new Map(previous.map(row => [JSON.stringify(row.options), row]))
      return groups.map(options => existing.get(JSON.stringify(options)) ??
        { options, index: 0, checked: false, username: "" })
    })
  }, [])

  useEffect(() => {
    let disposed = false
    const reload = () => {
      if (!disposed) refresh().catch(() => setError(true))
    }
    const subscription = listen("ssh-config-hosts-discovered", reload)
    subscription.then(reload).catch(() => setError(true))
    return () => {
      disposed = true
      request.current++
      subscription.then(stop => stop()).catch(() => {})
    }
  }, [refresh])

  if (!rows.length) return null

  const update = (row: Row, patch: Partial<Row>) =>
    setRows(prev => prev.map(item => item === row ? { ...item, ...patch } : item))

  const selected = rows.filter(row => row.checked).map(row => {
    const host = row.options[row.index]
    return [host.alias, (host.username || row.username).trim()] as const
  })
  const valid = selected.length > 0 && selected.every(([, user]) => user && user.toLowerCase() !== "git")

  const submit = async (skip: boolean) => {
    setBusy(true)
    setError(false)
    try {
      await invoke("review_ssh_hosts", {
        reviewed: rows.map(row => row.options),
        selected: skip ? {} : Object.fromEntries(selected),
      })
      request.current++
      setRows([])
      if (!skip) onImported()
    } catch {
      setError(true)
      await refresh().catch(() => setError(true))
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside aria-label="Import SSH hosts"
      className="absolute bottom-4 right-4 z-40 flex max-h-[calc(100%-2rem)] w-96 max-w-[calc(100%-2rem)] flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-xl">
      <h2 className="px-4 pt-3 text-sm font-semibold">Import SSH hosts</h2>
      <p className="px-4 pb-3 text-xs text-muted-foreground">From ~/.ssh/config. Unchecked hosts will be skipped.</p>
      <ul className="min-h-0 max-h-[40vh] overflow-y-auto">
        {rows.map(row => {
          const host = row.options[row.index]
          return (
            <li key={row.options[0].alias} className="border-t border-border px-4 py-3 text-xs">
              <label className="flex cursor-pointer items-center gap-3">
                <input type="checkbox" checked={row.checked} disabled={busy}
                  onChange={e => update(row, { checked: e.target.checked })} />
                <span className="min-w-0 break-all">
                  <span className="block font-semibold">{host.alias}</span>
                  <span className="text-muted-foreground">
                    {host.username && host.username + "@"}
                    {host.hostname.includes(":") ? "[" + host.hostname + "]" : host.hostname}:{host.port}
                  </span>
                </span>
              </label>
              {row.options.length > 1 && (
                <select aria-label={"Alias for " + host.hostname} disabled={busy} value={row.index}
                  className="mt-2 w-full rounded-md border border-border bg-popover p-1.5"
                  onChange={e => update(row, { index: Number(e.target.value), username: "" })}>
                  {row.options.map((option, index) => (
                    <option key={option.alias} value={index}>{option.alias} · {option.username || "No username"} · {option.port}</option>
                  ))}
                </select>
              )}
              {row.checked && !host.username && (
                <Input aria-label={"Username for " + host.alias} placeholder="Username required"
                  className="mt-2" disabled={busy} value={row.username}
                  onChange={e => update(row, { username: e.target.value })} />
              )}
            </li>
          )
        })}
      </ul>
      {error && <p role="alert" className="px-4 py-2 text-xs text-destructive">Could not save your choices. Review the list and try again.</p>}
      <div className="flex justify-end gap-2 border-t border-border p-3">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => submit(true)}>Skip</Button>
        <Button size="sm" disabled={busy || !valid} onClick={() => submit(false)}>Add selected ({selected.length})</Button>
      </div>
    </aside>
  )
}
