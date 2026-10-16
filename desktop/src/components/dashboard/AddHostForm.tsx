import { useState, useEffect } from "react"
import {
  Input,
  Label,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "ui"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ServerIcon,
  UserIcon,
  LockIcon,
  ViewIcon,
  ViewOffSlashIcon,
  Key01Icon,
} from "@hugeicons/core-free-icons"
import type { HostFormData } from "../../types"
import { loadSavedKeys, type StoredKey } from "./KeysView"

export interface AddHostFormProps {
  formData?: HostFormData
  onChange?: (data: HostFormData) => void
  isEditing?: boolean
}

export const DEFAULT_HOST_FORM_DATA: HostFormData = {
  ip: "",
  label: "",
  port: 22,
  username: "",
  password: "",
  keyId: "",
}

export function AddHostForm({ formData, onChange }: AddHostFormProps) {
  const [internalData, setInternalData] = useState<HostFormData>(DEFAULT_HOST_FORM_DATA)
  const [showPassword, setShowPassword] = useState(false)
  const [savedKeys, setSavedKeys] = useState<StoredKey[]>([])

  useEffect(() => {
    loadSavedKeys().then(setSavedKeys).catch(console.error)
  }, [])

  const currentData = formData ?? internalData

  const updateData = (nextData: HostFormData) => {
    if (onChange) {
      onChange(nextData)
    } else {
      setInternalData(nextData)
    }
  }

  return (
    <div className="flex flex-col gap-3.5 p-4 select-none">
      {/* 1. Address Section */}
      <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-2">
        <Label htmlFor="host-address" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
          Address <span className="text-destructive font-bold">*</span>
        </Label>
        <div className="relative flex items-center">
          <div className="absolute left-3 flex items-center pointer-events-none text-muted-foreground/70">
            <HugeiconsIcon icon={ServerIcon} strokeWidth={2} className="size-4" />
          </div>
          <Input
            id="host-address"
            placeholder="IP or Hostname (e.g. 192.168.1.100)"
            value={currentData.ip}
            onChange={(e) => updateData({ ...currentData, ip: e.target.value })}
            className="pl-9 h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
      </div>

      {/* 2. General Section (Label only) */}
      <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-2">
        <Label htmlFor="host-label" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
          General
        </Label>
        <Input
          id="host-label"
          placeholder="Label (e.g. Production Server)"
          value={currentData.label}
          onChange={(e) => updateData({ ...currentData, label: e.target.value })}
          className="h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>

      {/* 3. SSH Port Row (default 22 label removed) */}
      <div className="rounded-xl border border-border/60 bg-card/40 px-4 py-3 flex items-center">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <span className="text-muted-foreground">SSH on</span>
          <Input
            id="host-port"
            type="number"
            min={1}
            max={65535}
            value={currentData.port}
            onChange={(e) => updateData({ ...currentData, port: e.target.value === "" ? "" : Number(e.target.value) })}
            placeholder="22"
            className="w-16 h-8 text-center text-xs font-mono rounded-md border-border/70 bg-muted/20 focus-visible:ring-1 focus-visible:ring-ring px-1"
          />
          <span className="text-muted-foreground">port</span>
        </div>
      </div>

      {/* 4. Credentials Section */}
      <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-3">
        <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">
          Credentials
        </Label>

        {/* Username (Required) */}
        <div className="space-y-1">
          <Label htmlFor="host-username" className="text-xs font-medium text-foreground">
            Username <span className="text-destructive font-bold">*</span>
          </Label>
          <div className="relative flex items-center">
            <div className="absolute left-3 flex items-center pointer-events-none text-muted-foreground/70">
              <HugeiconsIcon icon={UserIcon} strokeWidth={2} className="size-4" />
            </div>
            <Input
              id="host-username"
              placeholder="Username (e.g. root or ubuntu)"
              value={currentData.username}
              onChange={(e) => updateData({ ...currentData, username: e.target.value })}
              className="pl-9 h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
        </div>

        {/* Password with Eye Toggle */}
        <div className="space-y-1">
          <Label htmlFor="host-password" className="text-xs font-medium text-foreground">
            Password
          </Label>
          <div className="relative flex items-center">
            <div className="absolute left-3 flex items-center pointer-events-none text-muted-foreground/70">
              <HugeiconsIcon icon={LockIcon} strokeWidth={2} className="size-4" />
            </div>
            <Input
              id="host-password"
              type={showPassword ? "text" : "password"}
              placeholder="Password (optional if using SSH Key)"
              value={currentData.password}
              onChange={(e) => updateData({ ...currentData, password: e.target.value })}
              className="pl-9 pr-9 h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2.5 flex items-center text-muted-foreground hover:text-foreground cursor-pointer transition-colors p-0.5"
              title={showPassword ? "Hide password" : "Show password"}
            >
              <HugeiconsIcon
                icon={showPassword ? ViewOffSlashIcon : ViewIcon}
                strokeWidth={2}
                className="size-3.5"
              />
              <span className="sr-only">Toggle password visibility</span>
            </button>
          </div>
        </div>

        {/* SSH Key Selection with Shadcn Select */}
        <div className="space-y-1.5 pt-1">
          <Label htmlFor="host-key-select" className="text-xs font-medium text-foreground">
            SSH Key
          </Label>
          <Select
            value={currentData.keyId || "none"}
            onValueChange={(val: string | null) => {
              updateData({ ...currentData, keyId: !val || val === "none" ? "" : val })
            }}
          >
            <SelectTrigger id="host-key-select" className="h-9">
              <SelectValue placeholder="None (Password authentication)">
                {(value: any) => {
                  if (!value || value === "none") {
                    return (
                      <span className="text-muted-foreground">
                        None (Password authentication)
                      </span>
                    )
                  }
                  const key = savedKeys.find((k) => k.id === value)
                  if (!key) {
                    return (
                      <span className="text-muted-foreground">
                        None (Password authentication)
                      </span>
                    )
                  }
                  return (
                    <span className="flex items-center gap-2 truncate">
                      <HugeiconsIcon icon={Key01Icon} strokeWidth={2} className="size-3.5 text-blue-500 shrink-0" />
                      <span className="truncate">{key.label}</span>
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        ({key.keyType || "SSH"})
                      </span>
                    </span>
                  )
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start" className="w-[330px]">
              <SelectItem value="none">
                <span className="text-muted-foreground">None (Password authentication)</span>
              </SelectItem>
              {savedKeys.map((key) => (
                <SelectItem key={key.id} value={key.id}>
                  <div className="flex items-center gap-2 min-w-0">
                    <HugeiconsIcon icon={Key01Icon} strokeWidth={2} className="size-3.5 text-blue-500 shrink-0" />
                    <span className="truncate">{key.label}</span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      ({key.keyType || "SSH"})
                    </span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  )
}
