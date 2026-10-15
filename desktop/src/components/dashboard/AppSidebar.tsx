import * as React from "react"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "ui"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ServerIcon,
  Key01Icon,
  FingerPrintIcon,
  LogsIcon,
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
    </Sidebar>
  )
}
