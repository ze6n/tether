import { useState, useEffect } from "react"
import {
  Button,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "ui"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  FolderTransferIcon,
  Tick02Icon,
  Delete02Icon,
  Edit02Icon,
  ServerIcon,
  UserIcon,
  LockIcon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { OsIcon } from "../OsIcon"
import type { StoredSftpConnection, SftpFormData, HostOsDetectedPayload } from "../../types"

interface SftpViewProps {
  onAddHost?: () => void
  onConnectHost?: (connection: StoredSftpConnection) => void
}

const DEFAULT_SFTP_FORM_DATA: SftpFormData = {
  name: "",
  address: "",
  port: 22,
  username: "root",
  password: "",
}

export function SftpView({ onAddHost, onConnectHost }: SftpViewProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formData, setFormData] = useState<SftpFormData>(DEFAULT_SFTP_FORM_DATA)
  const [showPassword, setShowPassword] = useState(false)
  const [connections, setConnections] = useState<StoredSftpConnection[]>([])

  const loadConnections = async () => {
    try {
      const data = await invoke<StoredSftpConnection[]>("get_sftp_connections")
      setConnections(data || [])
    } catch (err) {
      console.error("Failed to load SFTP connections:", err)
      setConnections([])
    }
  }

  useEffect(() => {
    loadConnections()

    const unlistenPromise = listen<HostOsDetectedPayload>("host-os-detected", (event) => {
      const { hostId, osName } = event.payload
      if (hostId && osName) {
        setConnections((prev) =>
          prev.map((c) => (c.id === hostId ? { ...c, osName } : c))
        )
      }
    })

    return () => {
      unlistenPromise.then((fn) => fn())
    }
  }, [])

  const canSave = Boolean(
    formData.address.trim() &&
    formData.username.trim()
  )

  const handleOpenSheet = () => {
    setEditingId(null)
    setFormData(DEFAULT_SFTP_FORM_DATA)
    setShowPassword(false)
    setIsOpen(true)
    onAddHost?.()
  }

  const handleEdit = (conn: StoredSftpConnection) => {
    setEditingId(conn.id)
    setFormData({
      name: conn.label || "",
      address: conn.address || "",
      port: conn.port || 22,
      username: conn.username || "root",
      password: conn.password || "",
    })
    setShowPassword(false)
    setIsOpen(true)
  }

  const handleSaveAndClose = async () => {
    if (!canSave) return

    const portNum = Number(formData.port) || 22
    const address = formData.address.trim()
    const username = formData.username.trim()
    const label = formData.name.trim()

    try {
      const saved = await invoke<StoredSftpConnection>("save_sftp_connection", {
        payload: {
          id: editingId || undefined,
          address,
          label: label || undefined,
          port: portNum,
          username,
          password: formData.password.trim() || undefined,
        },
      })

      if (editingId) {
        setConnections((prev) => prev.map((c) => (c.id === editingId ? saved : c)))
      } else {
        setConnections((prev) => [saved, ...prev])
      }

      setEditingId(null)
      setFormData(DEFAULT_SFTP_FORM_DATA)
      setIsOpen(false)
    } catch (err) {
      console.error("Failed to save SFTP connection:", err)
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await invoke("delete_sftp_connection", { id })
      setConnections((prev) => prev.filter((c) => c.id !== id))
      if (editingId === id) {
        setEditingId(null)
        setFormData(DEFAULT_SFTP_FORM_DATA)
        setIsOpen(false)
      }
    } catch (err) {
      console.error("Failed to delete SFTP connection:", err)
    }
  }

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 overflow-hidden">
      {/* Header with Title and "Add SFTP Host" button */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border/60">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={FolderTransferIcon} strokeWidth={2} className="size-5 text-primary" />
          <h2 className="text-lg font-semibold tracking-tight text-foreground font-heading">
            SFTP
          </h2>
        </div>
        <Button
          size="sm"
          className="gap-1.5"
          onClick={handleOpenSheet}
        >
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
          <span>Add SFTP Host</span>
        </Button>
      </div>

      {/* Main Content Area */}
      {connections.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center select-none">
          <div className="flex size-12 items-center justify-center rounded-full bg-muted/50 text-muted-foreground mb-3">
            <HugeiconsIcon icon={FolderTransferIcon} strokeWidth={1.5} className="size-6" />
          </div>
          <h3 className="text-sm font-medium text-foreground font-heading">
            No SFTP connections yet
          </h3>
          <p className="text-xs text-muted-foreground max-w-sm mt-1 mb-4">
            Add an SFTP connection with an address and credentials to quickly explore files and transfer data in the File Manager.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={handleOpenSheet}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
            <span>Add SFTP Host</span>
          </Button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6 select-none">
          <div className="grid grid-cols-[repeat(auto-fill,280px)] gap-3">
            {connections.map((conn) => {
              const displayTitle = conn.label || conn.address
              const displaySubtitle = `sftp, ${conn.username || "root"}@${conn.address}${
                conn.port && conn.port !== 22 ? `:${conn.port}` : ""
              }`

              return (
                <div
                  key={conn.id}
                  onClick={() => onConnectHost?.(conn)}
                  className="w-[280px] max-w-full group relative flex items-center justify-between p-3 rounded-2xl border border-border/60 bg-card/40 hover:bg-muted/15 hover:border-foreground/20 transition-all cursor-pointer select-none"
                  title={`Click to connect and open File Manager for ${displayTitle}`}
                >
                  {/* Left: Icon + Title & Subtitle */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {conn.osName ? (
                      <OsIcon os={conn.osName} size="md" className="shadow-xs" />
                    ) : (
                      <div className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary border border-border/40 shrink-0">
                        <HugeiconsIcon icon={FolderTransferIcon} strokeWidth={2} className="size-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-foreground truncate" title={displayTitle}>
                        {displayTitle}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono truncate" title={displaySubtitle}>
                        {displaySubtitle}
                      </div>
                    </div>
                  </div>

                  {/* Right: Edit & Delete Actions */}
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleEdit(conn)
                      }}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                      title="Edit SFTP connection"
                    >
                      <HugeiconsIcon icon={Edit02Icon} strokeWidth={2} className="size-3" />
                      <span className="sr-only">Edit SFTP connection</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleDelete(conn.id)
                      }}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                      title="Delete SFTP connection"
                    >
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} className="size-3" />
                      <span className="sr-only">Delete SFTP connection</span>
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Add / Edit SFTP Sheet */}
      <Sheet
        open={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open)
          if (!open) {
            setEditingId(null)
            setFormData(DEFAULT_SFTP_FORM_DATA)
          }
        }}
      >
        <SheetContent
          side="right"
          className="top-12 h-[calc(100vh-3rem)] w-full sm:max-w-md border-l border-border/60 bg-background/95 backdrop-blur-xl p-0 shadow-2xl flex flex-col"
        >
          <SheetHeader className="px-6 py-4 border-b border-border/40">
            <SheetTitle className="text-base font-semibold tracking-tight text-foreground font-heading">
              {editingId ? "Edit SFTP Connection" : "Add SFTP Connection"}
            </SheetTitle>
          </SheetHeader>

          {/* Clean 5-Field Form */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3.5 select-none">
            {/* 1. Name (Card label) */}
            <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-2">
              <Label htmlFor="sftp-name" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
                Name
              </Label>
              <Input
                id="sftp-name"
                placeholder="e.g. Production Storage, Backup Server"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>

            {/* 2. Address & Port */}
            <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2 space-y-2">
                  <Label htmlFor="sftp-address" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
                    Address <span className="text-destructive font-bold">*</span>
                  </Label>
                  <div className="relative flex items-center">
                    <div className="absolute left-3 flex items-center pointer-events-none text-muted-foreground/70">
                      <HugeiconsIcon icon={ServerIcon} strokeWidth={2} className="size-4" />
                    </div>
                    <Input
                      id="sftp-address"
                      placeholder="IP or Hostname"
                      value={formData.address}
                      onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                      className="pl-9 h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  </div>
                </div>

                <div className="col-span-1 space-y-2">
                  <Label htmlFor="sftp-port" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
                    Port
                  </Label>
                  <Input
                    id="sftp-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={formData.port}
                    onChange={(e) => setFormData({ ...formData, port: e.target.value })}
                    className="h-9 rounded-lg border-border/70 bg-muted/20 text-xs text-center font-mono focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </div>
              </div>
            </div>

            {/* 3. Username */}
            <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-2">
              <Label htmlFor="sftp-username" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
                Username <span className="text-destructive font-bold">*</span>
              </Label>
              <div className="relative flex items-center">
                <div className="absolute left-3 flex items-center pointer-events-none text-muted-foreground/70">
                  <HugeiconsIcon icon={UserIcon} strokeWidth={2} className="size-4" />
                </div>
                <Input
                  id="sftp-username"
                  placeholder="root"
                  value={formData.username}
                  onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                  className="pl-9 h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>
            </div>

            {/* 4. Password */}
            <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-2">
              <Label htmlFor="sftp-password" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
                Password
              </Label>
              <div className="relative flex items-center">
                <div className="absolute left-3 flex items-center pointer-events-none text-muted-foreground/70">
                  <HugeiconsIcon icon={LockIcon} strokeWidth={2} className="size-4" />
                </div>
                <Input
                  id="sftp-password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••••••"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className="pl-9 pr-9 h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 p-1 rounded hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  title={showPassword ? "Hide password" : "Show password"}
                >
                  <HugeiconsIcon
                    icon={showPassword ? ViewOffSlashIcon : ViewIcon}
                    strokeWidth={2}
                    className="size-3.5"
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="p-4 border-t border-border/40 flex justify-end gap-2 bg-card/20">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsOpen(false)}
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
              <span>{editingId ? "Save Changes" : "Save Connection"}</span>
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
