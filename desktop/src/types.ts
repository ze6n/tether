export type TabType = "new-tab" | "terminal" | "ssh";

export interface Tab {
  id: string;
  title: string;
  type?: TabType;
  hostId?: string;
}

export type DashboardSection = "hosts" | "keys" | "known-hosts" | "logs";

export interface StoredHost {
  id: string;
  ip: string;
  label?: string;
  port: number;
  username?: string;
  password?: string;
  keyId?: string;
  createdAt: number;
}

export interface HostFormData {
  ip: string;
  label: string;
  port: number | string;
  username: string;
  password: string;
  keyId: string;
}
