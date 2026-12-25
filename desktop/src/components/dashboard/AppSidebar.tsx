import * as React from "react"
import {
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
} from "@hugeicons/core-free-icons"
import type { DashboardSection } from "../../types"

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

      <SidebarFooter className="border-t border-sidebar-border/60 p-2">
        <div className="flex items-center justify-between group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-2">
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
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}
