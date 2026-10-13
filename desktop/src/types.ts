export type TabType = "new-tab" | "terminal" | "ssh";

export interface Tab {
  id: string;
  title: string;
  type?: TabType;
}

export type DashboardSection = "hosts" | "keys" | "known-hosts" | "logs";
