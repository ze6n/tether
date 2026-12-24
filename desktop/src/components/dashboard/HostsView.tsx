import { useState, useEffect } from "react"
import {
  Button,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "ui"
import { Terminal } from "lucide-react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  ServerIcon,
  Tick02Icon,
  Delete02Icon,
  Edit02Icon,
} from "@hugeicons/core-free-icons"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { AddHostForm, DEFAULT_HOST_FORM_DATA } from "./AddHostForm"
import { OsIcon } from "../OsIcon"
import type { DiscoveredHost, StoredHost, HostFormData, HostOsDetectedPayload } from "../../types"

interface HostsViewProps {
  discovery: DiscoveredHost | null
  onReviewClosed: () => void
  onOpenLocalTerminal: () => void
  onAddHost?: () => void
  onConnectHost?: (host: StoredHost) => void
}

const DRAFT_STORAGE_KEY = "ssh_client_add_host_draft"
const SAVED_HOSTS_STORAGE_KEY = "ssh_client_saved_hosts"

function loadDraft(): HostFormData {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY)
    if (!raw) return DEFAULT_HOST_FORM_DATA
    const parsed = JSON.parse(raw)
    return {
      ip: typeof parsed.ip === "string" ? parsed.ip : "",
      label: typeof parsed.label === "string" ? parsed.label : "",
      port: typeof parsed.port === "number" || typeof parsed.port === "string" ? parsed.port : 22,
      username: typeof parsed.username === "string" ? parsed.username : "",
      password: "", // Never restore password from localStorage draft
      keyId: typeof parsed.keyId === "string" ? parsed.keyId : "",
    }
  } catch {
    return DEFAULT_HOST_FORM_DATA
  }
}

function saveDraft(data: HostFormData) {
  // Never save plaintext passwords to browser localStorage
  const sanitized = {
    ip: data.ip,
    label: data.label,
    port: data.port,
    username: data.username,
    keyId: data.keyId,
  }
  const hasContent = Boolean(
    sanitized.ip.trim() ||
    sanitized.label.trim() ||
    sanitized.username.trim() ||
    sanitized.keyId.trim()
  )
  if (hasContent) {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(sanitized))
  } else {
    localStorage.removeItem(DRAFT_STORAGE_KEY)
  }
}

function clearDraft() {
  localStorage.removeItem(DRAFT_STORAGE_KEY)
}

export async function loadSavedHosts(): Promise<StoredHost[]> {
  try {
    // One-time migration: migrate legacy plaintext localStorage hosts to encrypted SQLite DB
    const legacyRaw = localStorage.getItem(SAVED_HOSTS_STORAGE_KEY)
    if (legacyRaw) {
      try {
        const parsed = JSON.parse(legacyRaw) as StoredHost[]
        for (const h of parsed) {
          await invoke("save_host", {
            payload: {
              id: h.id,
              ip: h.ip,
              label: h.label,
              port: Number(h.port) || 22,
              username: h.username,
              password: h.password,
              keyId: h.keyId,
            },
          })
        }
      } catch (e) {
        console.error("Failed to migrate legacy hosts:", e)
      } finally {
        localStorage.removeItem(SAVED_HOSTS_STORAGE_KEY)
        localStorage.removeItem(DRAFT_STORAGE_KEY)
      }
    }

    return await invoke<StoredHost[]>("get_hosts")
  } catch (err) {
    console.error("Failed to load hosts from db:", err)
    return []
  }
}

export function HostsView({ discovery, onReviewClosed, onOpenLocalTerminal, onAddHost, onConnectHost }: HostsViewProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [editingHostId, setEditingHostId] = useState<string | null>(null)
  const [formData, setFormData] = useState<HostFormData>(loadDraft)
  const [hosts, setHosts] = useState<StoredHost[]>([])

  useEffect(() => {
    loadSavedHosts().then(setHosts)

    const unlistenPromise = listen<HostOsDetectedPayload>("host-os-detected", (event) => {
      const { hostId, osName } = event.payload
      if (hostId && osName) {
        setHosts((prev) =>
          prev.map((h) => (h.id === hostId ? { ...h, osName } : h))
        )
      }
    })

    return () => {
      unlistenPromise.then((fn) => fn())
    }
  }, [])

  useEffect(() => {
    if (!discovery) return
    setEditingHostId(null)
    setFormData({
      ...DEFAULT_HOST_FORM_DATA,
      ip: discovery.hostname,
      label: discovery.alias,
      username: discovery.username,
      port: discovery.port,
    })
    setIsOpen(true)
  }, [discovery])

  const closeSheet = () => {
    setIsOpen(false)
    setEditingHostId(null)
    setFormData(DEFAULT_HOST_FORM_DATA)
    if (discovery) onReviewClosed()
  }

  // Saving a connection strictly requires at least IP/Hostname and Username
  const canSave = Boolean(
    formData.ip.trim() &&
    formData.username.trim()
  )

  const handleOpenSheet = () => {
    setEditingHostId(null)
    setFormData(loadDraft())
    setIsOpen(true)
    onAddHost?.()
  }

  const handleEditHost = (host: StoredHost) => {
    setEditingHostId(host.id)
    setFormData({
      ip: host.ip || "",
      label: host.label || "",
      port: host.port || 22,
      username: host.username || "",
      password: host.password || "",
      keyId: host.keyId || "",
    })
    setIsOpen(true)
  }

  const handleFormChange = (nextData: HostFormData) => {
    setFormData(nextData)
    if (!editingHostId && !discovery) {
      saveDraft(nextData)
    }
  }

  const handleSaveAndClose = async () => {
    if (!canSave) return

    const portNum = Number(formData.port) || 22
    const hostIp = formData.ip.trim()
    const hostUsername = formData.username.trim()

    try {
      const saved = await invoke<StoredHost>("save_host", {
        payload: {
          discoveryAlias: discovery?.alias,
          id: editingHostId || undefined,
          ip: hostIp,
          label: formData.label.trim() || undefined,
          port: portNum,
          username: hostUsername,
          password: formData.password.trim() || undefined,
          keyId: formData.keyId.trim() || undefined,
        },
      })

      if (editingHostId) {
        setHosts((prev) => prev.map((h) => (h.id === editingHostId ? saved : h)))
      } else {
        setHosts((prev) => [saved, ...prev])
      }

      if (!discovery) clearDraft()
      closeSheet()
    } catch (err) {
      console.error("Failed to save host to db:", err)
    }
  }

  const handleDeleteHost = async (id: string) => {
    try {
      await invoke("delete_host", { id })
      setHosts((prev) => prev.filter((h) => h.id !== id))
      if (editingHostId === id) {
        setEditingHostId(null)
        setFormData(DEFAULT_HOST_FORM_DATA)
        setIsOpen(false)
      }
    } catch (err) {
      console.error("Failed to delete host from db:", err)
    }
  }

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 overflow-hidden">
      <div className="flex items-center justify-between px-6 py-4 border-b border-border/60">
        <h2 className="text-lg font-semibold tracking-tight text-foreground font-heading">
          Hosts
        </h2>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={onOpenLocalTerminal}>
            <Terminal className="size-3.5" />
            <span>Local</span>
          </Button>
          <Button size="sm" className="gap-1.5" onClick={handleOpenSheet}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
            <span>Add Host</span>
          </Button>
        </div>
      </div>

      {/* Main content area */}
      {hosts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center select-none">
          <div className="flex size-12 items-center justify-center rounded-full bg-muted/50 text-muted-foreground mb-3">
            <HugeiconsIcon icon={ServerIcon} strokeWidth={1.5} className="size-6" />
          </div>
          <h3 className="text-sm font-medium text-foreground font-heading">
            No hosts yet
          </h3>
          <p className="text-xs text-muted-foreground max-w-sm mt-1 mb-4">
            Add a remote host or server with its address and credentials to manage and connect quickly.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={handleOpenSheet}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
            <span>Add Host</span>
          </Button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6 select-none">
          <div className="grid grid-cols-[repeat(auto-fill,280px)] gap-3">
            {hosts.map((host) => {
              const displayTitle = host.label || host.ip
              const displaySubtitle = `ssh${
                host.username
                  ? `, ${host.username}`
                  : host.label
                  ? `, ${host.ip}`
                  : ""
              }${host.port && host.port !== 22 ? `:${host.port}` : ""}`

              return (
                <div
                  key={host.id}
                  onClick={() => onConnectHost?.(host)}
                  className="w-[280px] max-w-full group relative flex items-center justify-between p-3 rounded-2xl border border-border/60 bg-card/40 hover:bg-muted/15 hover:border-foreground/20 transition-all cursor-pointer select-none"
                  title={`Click to connect to ${displayTitle}`}
                >
                  {/* Left: OS Squircle Icon + Title & Subtitle */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <OsIcon os={host.osName} size="md" className="shadow-sm" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-foreground truncate" title={displayTitle}>
                        {displayTitle}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate" title={displaySubtitle}>
                        {displaySubtitle}
                      </div>
                    </div>
                  </div>

                  {/* Right: Actions */}
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleEditHost(host)
                      }}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                      title="Edit host"
                    >
                      <HugeiconsIcon icon={Edit02Icon} strokeWidth={2} className="size-3" />
                      <span className="sr-only">Edit host</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleDeleteHost(host.id)
                      }}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                      title="Delete host"
                    >
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} className="size-3" />
                      <span className="sr-only">Delete host</span>
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Add / Edit Host Sheet */}
      <Sheet
        open={isOpen}
        onOpenChange={(open) => {
          if (!open) closeSheet()
        }}
      >
        <SheetContent
          side="right"
          className="top-12 h-[calc(100vh-3rem)] w-full sm:max-w-md border-l border-border/60 bg-background/95 backdrop-blur-xl p-0 shadow-2xl flex flex-col"
        >
          <SheetHeader className="px-6 py-4 border-b border-border/40">
            <SheetTitle className="text-base font-semibold tracking-tight text-foreground font-heading">
              {editingHostId ? "Edit Host" : "Add Host"}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto px-6 py-4">
            <AddHostForm
              formData={formData}
              onChange={handleFormChange}
            />
          </div>

          <div className="p-4 border-t border-border/40 bg-muted/10 flex items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={closeSheet}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!canSave}
              onClick={handleSaveAndClose}
              className="gap-1.5"
            >
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="size-3.5" />
              <span>{editingHostId ? "Update Host" : "Save Host"}</span>
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
