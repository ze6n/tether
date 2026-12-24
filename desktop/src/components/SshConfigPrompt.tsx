import { useEffect, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { Button } from "ui"
import type { DiscoveredHost } from "../types"

export function SshConfigPrompt({ onReview }: { onReview: (host: DiscoveredHost) => void }) {
  const [hosts, setHosts] = useState<DiscoveredHost[]>([])
  const [error, setError] = useState(false)

  useEffect(() => {
    let disposed = false
    let request = 0
    const refresh = async () => {
      const current = ++request
      const pending = await invoke<DiscoveredHost[]>("get_pending_ssh_hosts")
      if (!disposed && current === request) setHosts(pending)
    }
    const subscription = listen("ssh-config-hosts-discovered", () => {
      refresh().catch(console.error)
    })
    subscription.then(() => {
      if (!disposed) return refresh()
    }).catch(console.error)
    return () => {
      disposed = true
      subscription.then((stop) => stop())
    }
  }, [])

  const ignore = async (alias: string) => {
    try {
      await invoke("dismiss_ssh_host", { alias })
      setHosts((prev) => prev.filter((host) => host.alias !== alias))
      setError(false)
    } catch {
      setError(true)
    }
  }

  if (!hosts.length) return null

  return (
    <aside
      aria-label="SSH config suggestions"
      className="absolute bottom-4 right-4 z-40 w-96 max-w-[calc(100%-2rem)] rounded-xl border border-border bg-popover text-popover-foreground shadow-xl"
    >
      <h2 role="status" className="px-4 pt-3 text-sm font-semibold">
        {hosts.length === 1 ? "New SSH host detected" : `${hosts.length} new SSH hosts detected`}
      </h2>
      <p className="px-4 pb-3 text-xs text-muted-foreground">Found in ~/.ssh/config</p>
      <ul className="max-h-[40vh] overflow-y-auto">
        {hosts.map((host) => (
          <li key={host.alias} className="flex items-center gap-2 border-t border-border px-4 py-3">
            <div className="min-w-0 flex-1 text-xs">
              <p className="truncate font-semibold" title={host.alias}>{host.alias}</p>
              <p className="break-all text-muted-foreground">
                {host.username && `${host.username}@`}
                {host.hostname.includes(":") ? `[${host.hostname}]` : host.hostname}:{host.port}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => ignore(host.alias)}>Ignore</Button>
            <Button size="sm" onClick={() => onReview(host)}>Add Host</Button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="px-4 pb-3 text-xs text-destructive">Could not ignore host. Try again.</p>}
    </aside>
  )
}
