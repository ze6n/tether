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

export interface LocalFileItem {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink: boolean;
  is_hidden: boolean;
  size: number;
  modified_timestamp?: number;
  readonly: boolean;
  extension?: string;
  kind: string;
}

export interface DirectoryListing {
  current_path: string;
  parent_path?: string;
  home_path: string;
  items: LocalFileItem[];
  icons: Record<string, string>;
}
