import React, { useState, useRef } from "react"
import { Button, Input, Label, Textarea, cn } from "ui"

export interface KeyFormData {
  label: string
  privateKey: string
}

export interface AddKeyFormProps {
  formData?: KeyFormData
  onChange?: (data: KeyFormData) => void
  isEditing?: boolean
}

const DEFAULT_FORM_DATA: KeyFormData = {
  label: "",
  privateKey: "",
}

export function AddKeyForm({ formData, onChange, isEditing = false }: AddKeyFormProps) {
  const [internalData, setInternalData] = useState<KeyFormData>(DEFAULT_FORM_DATA)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const currentData = formData ?? internalData

  const updateData = (nextData: KeyFormData) => {
    if (onChange) {
      onChange(nextData)
    } else {
      setInternalData(nextData)
    }
  }

  const handleReadFile = (file?: File) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = (event) => {
      const content = event.target?.result as string
      if (content) {
        updateData({
          ...currentData,
          privateKey: content,
          label: currentData.label || file.name.replace(/\.[^/.]+$/, ""),
        })
      }
    }
    reader.readAsText(file)
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    handleReadFile(e.target.files?.[0])
  }

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
    handleReadFile(e.dataTransfer.files?.[0])
  }

  return (
    <div className="flex flex-col gap-3.5 p-4 select-none">
      {/* Top Card: Manual Key Fields */}
      <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-3.5">
        {/* Name / Label Field */}
        <div className="space-y-1.5">
          <Label htmlFor="key-name" className="text-xs font-medium text-foreground">
            Name
          </Label>
          <Input
            id="key-name"
            placeholder="e.g. Personal Laptop or Production"
            value={currentData.label}
            onChange={(e) => updateData({ ...currentData, label: e.target.value })}
            className="h-9 rounded-lg border-border/70 bg-muted/20 text-xs placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>

        {/* Private key Field */}
        <div className="space-y-1.5">
          <Label htmlFor="private-key" className="text-xs font-medium text-foreground">
            Private key <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="private-key"
            placeholder="Paste private key (PEM / OpenSSH format)..."
            value={currentData.privateKey}
            onChange={(e) => updateData({ ...currentData, privateKey: e.target.value })}
            className={cn(
              "rounded-lg border-border/70 bg-muted/20 text-xs font-mono placeholder:text-muted-foreground/50 focus-visible:ring-1 focus-visible:ring-ring",
              isEditing ? "min-h-[160px] resize-y" : "min-h-[110px] resize-none"
            )}
          />
          {isEditing && !currentData.privateKey && (
            <p className="text-[11px] text-amber-500/90 font-normal">
              No private key was saved for this entry. Paste your private key above to store it.
            </p>
          )}
        </div>
      </div>

      {/* Bottom Card: Import from key file */}
      {!isEditing && (
        <div className="rounded-xl border border-border/60 bg-card/40 p-4 space-y-3.5">
          {/* Drag and Drop Zone */}
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={cn(
              "border border-dashed border-border/80 hover:border-muted-foreground/50 hover:bg-muted/10 rounded-lg py-5 px-4 flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors",
              isDragging && "border-primary/70 bg-primary/5"
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileSelect}
            />
            {/* Custom SVG Icon */}
            <div className="relative size-10 flex items-center justify-center text-muted-foreground/80">
              <svg
                width="36"
                height="36"
                viewBox="0 0 36 36"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Dashed square with plus in top right */}
                <rect
                  x="17.5"
                  y="3.5"
                  width="14"
                  height="14"
                  rx="3.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeDasharray="2 2"
                />
                <path
                  d="M24.5 7.5V13.5M21.5 10.5H27.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                />
                {/* Document card outline */}
                <rect
                  x="6.5"
                  y="12.5"
                  width="16"
                  height="19"
                  rx="3.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                {/* Blue arrow pointing up-right */}
                <path
                  d="M17.5 25.5L22.5 20.5M22.5 20.5H19M22.5 20.5V24"
                  stroke="#38bdf8"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <p className="text-xs text-muted-foreground/80 text-center font-normal">
              Drag and drop a private key file to import
            </p>
          </div>

          {/* Import Action Button */}
          <Button
            onClick={() => fileInputRef.current?.click()}
            className="w-full bg-[#188dfa] hover:bg-[#188dfa]/90 active:bg-[#188dfa]/80 text-white font-medium rounded-lg h-9 text-xs shadow-sm transition-colors cursor-pointer"
          >
            Import from key file
          </Button>
        </div>
      )}
    </div>
  )
}
