import React, { useState } from "react"
import { SidebarProvider, SidebarInset } from "ui"
import { AppSidebar } from "./dashboard/AppSidebar"
import { HostsView } from "./dashboard/HostsView"
import { SftpView } from "./dashboard/SftpView"
import { KeysView } from "./dashboard/KeysView"
import { KnownHostsView } from "./dashboard/KnownHostsView"
import type { DashboardSection, DiscoveredHost, StoredHost, StoredSftpConnection } from "../types"

const SECTION_TITLES: Record<DashboardSection, string> = {
  hosts: "Hosts",
  sftp: "SFTP",
  keys: "Keys",
  "known-hosts": "Known Hosts",
  logs: "Logs",
}

interface DashboardViewProps {
  discovery: DiscoveredHost | null
  onReviewClosed: () => void
  onOpenLocalTerminal: () => void
  onConnectHost?: (host: StoredHost) => void
  onConnectSftpHost?: (connection: StoredSftpConnection) => void
}

export function DashboardView({ discovery, onReviewClosed, onOpenLocalTerminal, onConnectHost, onConnectSftpHost }: DashboardViewProps) {
  const [activeSection, setActiveSection] = useState<DashboardSection>("hosts")

  React.useEffect(() => {
    if (discovery) setActiveSection("hosts")
  }, [discovery])

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "16rem",
        } as React.CSSProperties
      }
      className="w-full h-full min-h-0 overflow-hidden"
    >
      <AppSidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
      />
      <SidebarInset className="flex flex-1 flex-col h-full min-h-0 bg-background select-none overflow-hidden">
        {activeSection === "hosts" ? (
          <HostsView
            discovery={discovery}
            onReviewClosed={onReviewClosed}
            onOpenLocalTerminal={onOpenLocalTerminal}
            onConnectHost={onConnectHost}
          />
        ) : activeSection === "sftp" ? (
          <SftpView onConnectHost={onConnectSftpHost} />
        ) : activeSection === "keys" ? (
          <KeysView />
        ) : activeSection === "known-hosts" ? (
          <KnownHostsView onConnectHost={onConnectHost} />
        ) : (
          <div className="flex flex-1 items-center justify-center h-full min-h-0">
            <h1 className="text-xl font-semibold tracking-tight text-muted-foreground">
              {SECTION_TITLES[activeSection]}
            </h1>
          </div>
        )}
      </SidebarInset>
    </SidebarProvider>
  )
}
