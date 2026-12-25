type TabType = "new-tab" | "terminal" | "ssh";

export interface Tab {
  id: string;
  title: string;
  type?: TabType;
  hostId?: string;
  osName?: string;
  cwd?: string;
}

export type DashboardSection = "hosts" | "sftp" | "keys" | "known-hosts" | "logs";

export interface DiscoveredHost {
  alias: string;
  hostname: string;
  username: string;
  port: number;
}

export interface StoredHost {
  id: string;
  ip: string;
  label?: string;
  port: number;
  username?: string;
  password?: string;
  keyId?: string;
  osName?: string;
  createdAt: number;
}

export interface StoredSftpConnection {
  id: string;
  address: string;
  label?: string;
  port: number;
  username?: string;
  password?: string;
  osName?: string;
  createdAt: number;
}

export type RemoteHostTarget = StoredHost | StoredSftpConnection;

export interface HostOsDetectedPayload {
  hostId: string;
  osName: string;
  tabId?: string;
}

export interface HostFormData {
  ip: string;
  label: string;
  port: number | string;
  username: string;
  password: string;
  keyId: string;
}

export interface SftpFormData {
  name: string;
  address: string;
  port: number | string;
  username: string;
  password: string;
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

export interface RemoteFileItem {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink: boolean;
  is_hidden: boolean;
  size: number;
  modified_timestamp?: number;
  permissions: number;
  permissions_str: string;
  extension?: string;
  kind: string;
}

export interface RemoteDirectoryListing {
  current_path: string;
  parent_path?: string;
  home_path: string;
  items: RemoteFileItem[];
  icons: Record<string, string>;
}

type TransferDirection = "upload" | "download";

type TransferStatus =
  | "queued"
  | "transferring"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface TransferProgressPayload {
  id: string;
  source_path: string;
  target_path: string;
  direction: TransferDirection;
  transferred_bytes: number;
  total_bytes: number;
  speed_bps: number;
  status: TransferStatus;
  error?: string;
}

export interface TransferQueueItem {
  id: string;
  source_path: string;
  target_path: string;
  filename: string;
  direction: TransferDirection;
  transferred_bytes: number;
  total_bytes: number;
  speed_bps: number;
  status: TransferStatus;
  error?: string;
  created_at: number;
}

export interface StoredKnownHost {
  id: string;
  hostname: string;
  port: number;
  keyType: string;
  publicKey: string;
  fingerprint: string;
  createdAt: number;
}

export interface HostVerificationRequest {
  verificationId: string;
  tabId: string;
  hostname: string;
  port: number;
  keyType: string;
  fingerprint: string;
  status: "not_found" | "mismatch";
  previousFingerprint?: string;
}

