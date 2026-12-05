import * as React from "react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "ui"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ServerIcon,
  Key01Icon,
  FingerPrintIcon,
  LogsIcon,
  FolderTransferIcon,
  Settings02Icon,
  Refresh04Icon,
  ArrowDown02Icon,
  Refresh01Icon,
  Alert02Icon,
} from "@hugeicons/core-free-icons"
import type { DashboardSection } from "../../types"
import {
  subscribeUpdater,
  checkForUpdates,
  startDownload,
  applyUpdateNow,
  canRetryInstall,
  UpdaterState,
} from "../../lib/updater"
import type { ReleaseNoteGroup } from "../../lib/releaseNotes"
import { SidebarUpdateReleaseNotes } from "./SidebarUpdateReleaseNotes"

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  activeSection?: DashboardSection
  onSelectSection?: (section: DashboardSection) => void
}

const NAV_ITEMS: {
  id: DashboardSection
  title: string
  icon: typeof ServerIcon
}[] = [
  { id: "hosts", title: "Hosts", icon: ServerIcon },
  { id: "sftp", title: "SFTP", icon: FolderTransferIcon },
  { id: "keys", title: "Keys", icon: Key01Icon },
  { id: "known-hosts", title: "Known Hosts", icon: FingerPrintIcon },
  { id: "logs", title: "Logs", icon: LogsIcon },
]

export function AppSidebar({
  activeSection = "hosts",
  onSelectSection,
  ...props
}: AppSidebarProps) {
  const [updaterState, setUpdaterState] = React.useState<UpdaterState>({ status: "idle" })
  const [releaseNotesOpen, setReleaseNotesOpen] = React.useState(false)

  React.useEffect(() => {
    return subscribeUpdater(setUpdaterState)
  }, [])

  const renderReleaseNotesTrigger = (opts: {
    button: React.ReactElement
    title: string
    actionHint: string
    version: string
    releaseNotes: ReleaseNoteGroup[]
    omittedReleaseCount: number
  }) => {
    const hasNotes = opts.releaseNotes.length > 0
    if (!hasNotes) {
      return (
        <Tooltip>
          <TooltipTrigger render={opts.button} />
          <TooltipContent side="top" sideOffset={6} className="max-w-xs">
            <div className="flex flex-col gap-0.5">
              <span className="font-medium text-xs">{opts.title}</span>
              <span className="text-[11px] text-muted-foreground">{opts.actionHint}</span>
            </div>
          </TooltipContent>
        </Tooltip>
      )
    }

    return (
      <Popover
        open={releaseNotesOpen}
        onOpenChange={(open, details) => {
          if (details.reason === "trigger-press") {
            details.cancel()
            return
          }
          setReleaseNotesOpen(open)
        }}
      >
        <PopoverTrigger openOnHover closeDelay={150} render={opts.button} />
        <PopoverContent side="top" align="center" sideOffset={8} initialFocus={false}>
          <SidebarUpdateReleaseNotes
            title={opts.title}
            actionHint={opts.actionHint}
            version={opts.version}
            releaseNotes={opts.releaseNotes}
            omittedReleaseCount={opts.omittedReleaseCount}
          />
        </PopoverContent>
      </Popover>
    )
  }

  const renderUpdaterAction = () => {
    if (updaterState.status === "downloading") {
      const radius = 11
      const circumference = 2 * Math.PI * radius
      const safePct = Math.max(0, Math.min(100, updaterState.progress))
      const strokeDashoffset = circumference * (1 - safePct / 100)

      return (
        <Tooltip>
          <TooltipTrigger
            render={
              <div
                role="status"
                aria-label={`Downloading update ${safePct}%`}
                className="relative flex size-8 items-center justify-center rounded-full select-none"
              >
                <svg className="size-8 -rotate-90" viewBox="0 0 32 32">
                  <circle
                    cx="16"
                    cy="16"
                    r={radius}
                    className="stroke-muted-foreground/20"
                    strokeWidth="2.5"
                    fill="none"
                  />
                  <circle
                    cx="16"
                    cy="16"
                    r={radius}
                    className="stroke-primary transition-all duration-200 ease-out"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    fill="none"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                  />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center text-primary pointer-events-none">
                  <HugeiconsIcon
                    icon={ArrowDown02Icon}
                    strokeWidth={2.2}
                    className="size-3.5 animate-pulse"
                  />
                </div>
              </div>
            }
          />
          <TooltipContent side="top" sideOffset={6}>
            <span>Downloading update: {safePct}%</span>
          </TooltipContent>
        </Tooltip>
      )
    }

    if (updaterState.status === "available") {
      return renderReleaseNotesTrigger({
        title: `Update v${updaterState.version} available`,
        actionHint: "Click to download",
        version: updaterState.version,
        releaseNotes: updaterState.releaseNotes,
        omittedReleaseCount: updaterState.omittedReleaseCount,
        button: (
          <button
            type="button"
            onClick={() => startDownload()}
            aria-label={`Update v${updaterState.version} ready to download`}
            className="relative flex size-8 items-center justify-center rounded-full text-muted-foreground/80 hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer select-none"
          >
            <HugeiconsIcon icon={ArrowDown02Icon} strokeWidth={2} className="size-4" />
            {/* White highlight mark: single dot on top right */}
            <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-white shadow-xs" />
          </button>
        ),
      })
    }

    if (updaterState.status === "ready") {
      return renderReleaseNotesTrigger({
        title: `Update downloaded (v${updaterState.version})`,
        actionHint: "Click to restart",
        version: updaterState.version,
        releaseNotes: updaterState.releaseNotes,
        omittedReleaseCount: updaterState.omittedReleaseCount,
        button: (
          <button
            type="button"
            onClick={() => applyUpdateNow()}
            aria-label={`Restart to apply update v${updaterState.version}`}
            className="flex size-8 items-center justify-center rounded-full text-emerald-400 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 transition-all cursor-pointer shadow-xs"
          >
            <HugeiconsIcon icon={Refresh01Icon} strokeWidth={2.2} className="size-4 animate-spin-slow" />
          </button>
        ),
      })
    }

    if (updaterState.status === "installing") {
      return (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                disabled
                aria-label={`Installing update${updaterState.version ? ` v${updaterState.version}` : ""}...`}
                className="flex size-8 items-center justify-center rounded-full text-emerald-400/70 bg-emerald-500/10 border border-emerald-500/20 cursor-wait select-none"
              >
                <HugeiconsIcon icon={Refresh01Icon} strokeWidth={2.2} className="size-4 animate-spin" />
              </button>
            }
          />
          <TooltipContent side="top" sideOffset={6}>
            <span>Installing update{updaterState.version ? ` v${updaterState.version}` : ""}...</span>
          </TooltipContent>
        </Tooltip>
      )
    }

    if (updaterState.status === "error") {
      const retryInstall = canRetryInstall()
      return (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => (retryInstall ? applyUpdateNow() : checkForUpdates())}
                aria-label="Update failed, click to retry"
                className="flex size-8 items-center justify-center rounded-full text-destructive bg-destructive/15 hover:bg-destructive/25 border border-destructive/30 transition-colors cursor-pointer select-none"
              >
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} className="size-4" />
              </button>
            }
          />
          <TooltipContent side="top" sideOffset={6} className="max-w-xs">
            <div className="flex flex-col gap-0.5">
              <span className="font-medium text-xs">
                Update failed{updaterState.version ? ` (v${updaterState.version})` : ""}
              </span>
              <span className="text-[11px] text-muted-foreground break-words">
                {updaterState.message}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {retryInstall ? "Click to retry install" : "Click to check again"}
              </span>
            </div>
          </TooltipContent>
        </Tooltip>
      )
    }

    const isChecking = updaterState.status === "checking"

    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              disabled={isChecking}
              onClick={() => checkForUpdates()}
              aria-label={isChecking ? "Checking for updates..." : "Check for updates"}
              className={`flex size-8 items-center justify-center rounded-full transition-colors select-none ${
                isChecking
                  ? "text-muted-foreground/40 cursor-wait"
                  : "text-muted-foreground/60 hover:text-foreground hover:bg-sidebar-accent cursor-pointer"
              }`}
            >
              <HugeiconsIcon
                icon={Refresh04Icon}
                strokeWidth={2}
                className={`size-4 ${isChecking ? "animate-spin text-muted-foreground/70" : ""}`}
              />
            </button>
          }
        />
        <TooltipContent side="top" sideOffset={6}>
          <span>{isChecking ? "Checking for updates..." : "Check for updates"}</span>
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu className="mt-2 gap-1.5">
              {NAV_ITEMS.map((item) => (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    tooltip={item.title}
                    isActive={activeSection === item.id}
                    onClick={() => onSelectSection?.(item.id)}
                  >
                    <HugeiconsIcon icon={item.icon} strokeWidth={2} />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      {/* Sticky Bottom Settings & Updates Section */}
      <SidebarFooter className="border-t border-sidebar-border/60 p-2">
        <div className="flex items-center justify-between group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-2">
          {/* Left: Grayscaled Settings icon */}
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label="Settings"
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground/50 hover:text-muted-foreground/80 hover:bg-sidebar-accent transition-colors select-none cursor-default"
                >
                  <HugeiconsIcon
                    icon={Settings02Icon}
                    strokeWidth={2}
                    className="size-4 grayscale opacity-60"
                  />
                </button>
              }
            />
            <TooltipContent side="top" sideOffset={6}>
              <span>Settings</span>
            </TooltipContent>
          </Tooltip>

          {/* Right: Check for updates / download / restart */}
          {renderUpdaterAction()}
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}
