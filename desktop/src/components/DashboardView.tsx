import React from "react"
import { SidebarProvider, SidebarInset } from "ui"
import { AppSidebar } from "./dashboard/AppSidebar"

export function DashboardView() {
  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "16rem",
        } as React.CSSProperties
      }
      className="w-full h-full min-h-0 overflow-hidden"
    >
      <AppSidebar />
      <SidebarInset className="flex flex-1 items-center justify-center h-full min-h-0 bg-background select-none">
        <h1 className="text-xl font-semibold tracking-tight text-muted-foreground">
          Hosts
        </h1>
      </SidebarInset>
    </SidebarProvider>
  )
}
