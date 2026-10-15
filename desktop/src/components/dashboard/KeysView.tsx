import { useState, useEffect } from "react"
import {
  Button,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "ui"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, Key01Icon, Tick02Icon, Delete02Icon, Edit02Icon } from "@hugeicons/core-free-icons"
import { invoke } from "@tauri-apps/api/core"
import { AddKeyForm, type KeyFormData } from "./AddKeyForm"

interface KeysViewProps {
  onAddKey?: () => void
}

export interface StoredKey {
  id: string
  label: string
  keyType?: string
  privateKey?: string
  createdAt: number
}

export function detectKeyType(privateKey?: string): string {
  const priv = (privateKey || "").trim()

  if (priv) {
    if (priv.includes("BEGIN RSA PRIVATE KEY")) return "RSA"
    if (priv.includes("BEGIN EC PRIVATE KEY")) return "ECDSA"
    if (priv.includes("BEGIN DSA PRIVATE KEY")) return "DSA"
    if (priv.includes("BEGIN OPENSSH PRIVATE KEY")) {
      try {
        const lines = priv
          .split("\n")
          .filter((l) => !l.startsWith("-----") && l.trim().length > 0)
          .join("")
        const binary = atob(lines)
        if (binary.includes("ssh-ed25519")) return "ED25519"
        if (binary.includes("ecdsa-sha2-nistp256")) return "ECDSA (P-256)"
        if (binary.includes("ecdsa-sha2-nistp384")) return "ECDSA (P-384)"
        if (binary.includes("ecdsa-sha2-nistp521")) return "ECDSA (P-521)"
        if (binary.includes("sk-ssh-ed25519")) return "ED25519-SK"
        if (binary.includes("sk-ecdsa-sha2")) return "ECDSA-SK"
        if (binary.includes("ssh-rsa")) return "RSA"
        if (binary.includes("ssh-dss")) return "DSA"
      } catch {
        // Fallback
      }
    }
  }

  return "ED25519"
}

export const DRAFT_STORAGE_KEY = "ssh_client_add_key_draft"
export const SAVED_KEYS_STORAGE_KEY = "ssh_client_saved_keys"

const EMPTY_FORM_DATA: KeyFormData = {
  label: "",
  privateKey: "",
}

function loadDraft(): KeyFormData {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY)
    if (!raw) return EMPTY_FORM_DATA
    const parsed = JSON.parse(raw)
    return {
      label: typeof parsed.label === "string" ? parsed.label : "",
      privateKey: "",
    }
  } catch {
    return EMPTY_FORM_DATA
  }
}

function saveDraft(data: KeyFormData) {
  // Never save plaintext private keys to browser localStorage
  const sanitized = {
    label: data.label,
  }
  const hasContent = Boolean(sanitized.label.trim())
  if (hasContent) {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(sanitized))
  } else {
    localStorage.removeItem(DRAFT_STORAGE_KEY)
  }
}

function clearDraft() {
  localStorage.removeItem(DRAFT_STORAGE_KEY)
}

export async function loadSavedKeys(): Promise<StoredKey[]> {
  try {
    // One-time migration: migrate legacy plaintext localStorage keys to encrypted SQLite DB
    const legacyRaw = localStorage.getItem(SAVED_KEYS_STORAGE_KEY)
    if (legacyRaw) {
      try {
        const parsed = JSON.parse(legacyRaw) as any[]
        for (const k of parsed) {
          await invoke("save_key", {
            payload: {
              id: k.id,
              label: k.label,
              keyType: k.keyType || detectKeyType(k.privateKey),
              privateKey: k.privateKey,
            },
          })
        }
      } catch (e) {
        console.error("Failed to migrate legacy keys:", e)
      } finally {
        localStorage.removeItem(SAVED_KEYS_STORAGE_KEY)
        localStorage.removeItem(DRAFT_STORAGE_KEY)
      }
    }

    return await invoke<StoredKey[]>("get_keys")
  } catch (err) {
    console.error("Failed to load keys from db:", err)
    return []
  }
}

export function KeysView({ onAddKey }: KeysViewProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [formData, setFormData] = useState<KeyFormData>(loadDraft)
  const [keys, setKeys] = useState<StoredKey[]>([])

  useEffect(() => {
    loadSavedKeys().then(setKeys)
  }, [])

  const hasData = Boolean(
    formData.label.trim() ||
    formData.privateKey.trim()
  )

  const handleOpenSheet = () => {
    setEditingKeyId(null)
    setFormData(loadDraft())
    setIsOpen(true)
    onAddKey?.()
  }

  const handleEditKey = (key: StoredKey) => {
    setEditingKeyId(key.id)
    setFormData({
      label: key.label || "",
      privateKey: "",
    })
    setIsOpen(true)

    // Decrypt private key on-demand for editing in secure memory
    invoke<string>("get_key_private", { id: key.id })
      .then((priv) => {
        setFormData((prev) => ({ ...prev, privateKey: priv }))
      })
      .catch((err) => {
        console.error("Failed to decrypt private key for edit:", err)
      })
  }

  const handleFormChange = (nextData: KeyFormData) => {
    setFormData(nextData)
    if (!editingKeyId) {
      saveDraft(nextData)
    }
  }

  const handleSaveAndClose = async () => {
    if (!hasData) return

    const keyType = detectKeyType(formData.privateKey)
    try {
      const saved = await invoke<StoredKey>("save_key", {
        payload: {
          id: editingKeyId || undefined,
          label: formData.label.trim() || "SSH Key " + new Date().toLocaleDateString(),
          keyType,
          privateKey: formData.privateKey.trim() || undefined,
        },
      })

      if (editingKeyId) {
        setKeys((prev) => prev.map((k) => (k.id === editingKeyId ? saved : k)))
      } else {
        setKeys((prev) => [saved, ...prev])
      }

      setEditingKeyId(null)
      clearDraft()
      setFormData(EMPTY_FORM_DATA)
      setIsOpen(false)
    } catch (err) {
      console.error("Failed to save encrypted key:", err)
    }
  }

  const handleDeleteKey = async (id: string) => {
    try {
      await invoke("delete_key", { id })
      setKeys((prev) => prev.filter((k) => k.id !== id))
      if (editingKeyId === id) {
        setEditingKeyId(null)
        setFormData(EMPTY_FORM_DATA)
        setIsOpen(false)
      }
    } catch (err) {
      console.error("Failed to delete key from db:", err)
    }
  }

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 overflow-hidden">
      {/* Header with side heading and "Add Key" button */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border/60">
        <h2 className="text-lg font-semibold tracking-tight text-foreground font-heading">
          Keys
        </h2>
        <Button
          size="sm"
          className="gap-1.5"
          onClick={handleOpenSheet}
        >
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
          <span>Add Key</span>
        </Button>
      </div>

      {/* Main content area */}
      {keys.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center select-none">
          <div className="flex size-12 items-center justify-center rounded-full bg-muted/50 text-muted-foreground mb-3">
            <HugeiconsIcon icon={Key01Icon} strokeWidth={1.5} className="size-6" />
          </div>
          <h3 className="text-sm font-medium text-foreground font-heading">
            No SSH keys yet
          </h3>
          <p className="text-xs text-muted-foreground max-w-sm mt-1 mb-4">
            Add an existing private key or generate a new key pair to authenticate with your remote hosts.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={handleOpenSheet}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
            <span>Add Key</span>
          </Button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6 select-none">
          <div className="grid grid-cols-[repeat(auto-fill,280px)] gap-3">
            {keys.map((key) => (
              <div
                key={key.id}
                className="w-[280px] max-w-full group relative flex items-center justify-between p-3 rounded-2xl border border-border/60 bg-card/40 hover:bg-muted/10 hover:border-border transition-all"
              >
                {/* Left: Blue Icon + Title & Type */}
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-blue-600 text-white shrink-0 shadow-sm">
                    <HugeiconsIcon icon={Key01Icon} strokeWidth={2} className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground truncate" title={key.label}>
                      {key.label}
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      Type {key.keyType || detectKeyType(key.privateKey)}
                    </div>
                  </div>
                </div>

                {/* Right: Actions */}
                <div className="flex items-center gap-1 shrink-0 ml-2">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => handleEditKey(key)}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                    title="Edit key"
                  >
                    <HugeiconsIcon icon={Edit02Icon} strokeWidth={2} className="size-3" />
                    <span className="sr-only">Edit key</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => handleDeleteKey(key.id)}
                    className="text-muted-foreground hover:text-destructive cursor-pointer"
                    title="Delete key"
                  >
                    <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} className="size-3" />
                    <span className="sr-only">Delete key</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Key Sheet */}
      <Sheet
        open={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open)
          if (!open) {
            setEditingKeyId(null)
            setFormData(EMPTY_FORM_DATA)
          }
        }}
      >
        <SheetContent className="w-[380px] sm:max-w-[400px] overflow-hidden p-0">
          {/* Tick mark button next to close button (visible only when fields have data) */}
          {hasData && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleSaveAndClose}
              className="absolute top-4 right-11 text-muted-foreground hover:text-foreground cursor-pointer z-10 transition-opacity"
              title="Save key"
            >
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="size-3.5" />
              <span className="sr-only">Save key</span>
            </Button>
          )}

          <SheetHeader className="px-5 pt-5 pb-1">
            <SheetTitle>{editingKeyId ? "Edit Key" : "Add Key"}</SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto flex-1 no-scrollbar pb-4">
            <AddKeyForm
              formData={formData}
              onChange={handleFormChange}
              isEditing={Boolean(editingKeyId)}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
