type TabType = "new-tab" | "terminal" | "ssh";

export interface Tab {
  id: string;
  title: string;
  type?: TabType;
  hostId?: string;
  osName?: string;
  cwd?: string;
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

export interface StoredKnownHost {
  id: string;
  hostname: string;
  port: number;
  keyType: string;
  publicKey: string;
  fingerprint: string;
  createdAt: number;
}

export interface HostOsDetectedPayload {
  hostId: string;
  osName: string;
  tabId?: string;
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
