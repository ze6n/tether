import React, { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { StoredHost, StoredSftpConnection, RemoteHostTarget, HostOsDetectedPayload } from "../../types";
import { OsIcon } from "../OsIcon";
import { Search, Server, ArrowRight, RefreshCw, FolderInput } from "lucide-react";

interface RemoteHostPickerProps {
  onSelectHost: (target: RemoteHostTarget) => void;
  connectingHostId?: string | null;
  onNavigateToHosts?: () => void;
}

export const RemoteHostPicker: React.FC<RemoteHostPickerProps> = ({
  onSelectHost,
  connectingHostId,
  onNavigateToHosts,
}) => {
  const [sftpConnections, setSftpConnections] = useState<StoredSftpConnection[]>([]);
  const [sshHosts, setSshHosts] = useState<StoredHost[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<"sftp" | "ssh">("sftp");

  const loadData = async () => {
    setLoading(true);
    try {
      const [sftpData, sshData] = await Promise.all([
        invoke<StoredSftpConnection[]>("get_sftp_connections"),
        invoke<StoredHost[]>("get_hosts"),
      ]);
      setSftpConnections(sftpData || []);
      setSshHosts(sshData || []);
    } catch (err) {
      console.error("Failed to load hosts / sftp connections:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();

    const unlistenPromise = listen<HostOsDetectedPayload>(
      "host-os-detected",
      (event) => {
        const { hostId, osName } = event.payload;
        if (hostId && osName) {
          setSftpConnections((prev) =>
            prev.map((c) => (c.id === hostId ? { ...c, osName } : c))
          );
          setSshHosts((prev) =>
            prev.map((h) => (h.id === hostId ? { ...h, osName } : h))
          );
        }
      }
    );

    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  const sftpCount = sftpConnections.length;
  const sshCount = sshHosts.length;

  const currentList = activeCategory === "sftp" ? sftpConnections : sshHosts;

  const filteredItems = currentList.filter((item) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    const labelMatch = item.label?.toLowerCase().includes(q);
    const userMatch = item.username?.toLowerCase().includes(q);
    const hostAddr = "address" in item ? item.address : item.ip;
    const addrMatch = hostAddr?.toLowerCase().includes(q);
    return Boolean(labelMatch || userMatch || addrMatch);
  });

  return (
    <div className="flex flex-col h-full w-full bg-background text-foreground select-none overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-border/50 bg-card/20">
        <div className="flex items-center gap-2">
          <FolderInput className="w-4 h-4 text-primary" />
          <span className="text-xs font-semibold tracking-wide text-foreground">
            Connect Remote Filesystem
          </span>
        </div>
        <button
          type="button"
          onClick={loadData}
          title="Refresh saved connections"
          className="p-1 hover:bg-muted/40 rounded text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Category Tabs: SFTP vs SSH */}
      <div className="flex items-center gap-1 px-3 pt-2.5 pb-1 border-b border-border/30 bg-muted/5">
        <button
          type="button"
          onClick={() => setActiveCategory("sftp")}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer ${
            activeCategory === "sftp"
              ? "bg-secondary text-foreground shadow-xs border border-border/60"
              : "text-muted-foreground hover:text-foreground hover:bg-muted/20"
          }`}
        >
          <span>SFTP Connections</span>
          <span
            className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold ${
              activeCategory === "sftp"
                ? "bg-primary/20 text-primary"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {sftpCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveCategory("ssh")}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer ${
            activeCategory === "ssh"
              ? "bg-secondary text-foreground shadow-xs border border-border/60"
              : "text-muted-foreground hover:text-foreground hover:bg-muted/20"
          }`}
        >
          <span>SSH Hosts</span>
          <span
            className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold ${
              activeCategory === "ssh"
                ? "bg-primary/20 text-primary"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {sshCount}
          </span>
        </button>
      </div>

      {/* Search Input Bar */}
      <div className="p-3 border-b border-border/40 bg-muted/10">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              activeCategory === "sftp"
                ? "Filter SFTP connections by name, address, or user..."
                : "Filter SSH hosts by name or user..."
            }
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-muted/30 border border-border/60 rounded-md text-foreground placeholder:text-muted-foreground outline-none focus:border-ring focus:ring-1 focus:ring-ring/40 transition-colors"
          />
        </div>
      </div>

      {/* Host Cards List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-48 gap-3 text-muted-foreground">
            <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <span className="text-xs">Loading available servers...</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-56 text-muted-foreground gap-3 text-center px-4">
            {activeCategory === "sftp" ? (
              <FolderInput className="w-8 h-8 opacity-30 text-muted-foreground" />
            ) : (
              <Server className="w-8 h-8 opacity-30 text-muted-foreground" />
            )}
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground/80">
                {searchQuery
                  ? "No matching connections found"
                  : activeCategory === "sftp"
                  ? "No saved SFTP connections"
                  : "No saved SSH hosts"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {searchQuery
                  ? "Try checking your search query or clear the filter"
                  : activeCategory === "sftp"
                  ? "Add an SFTP connection in the dashboard to access it directly here"
                  : "Add your server in the Hosts dashboard to start transferring files"}
              </p>
            </div>
            {onNavigateToHosts && !searchQuery && (
              <button
                type="button"
                onClick={onNavigateToHosts}
                className="mt-1 px-3 py-1.5 text-xs font-medium bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors cursor-pointer"
              >
                Go to Dashboard
              </button>
            )}
          </div>
        ) : (
          filteredItems.map((item) => {
            const isConnecting = connectingHostId === item.id;
            const isSftp = activeCategory === "sftp";
            const hostAddr = "address" in item ? item.address : item.ip;
            const displayTitle = item.label || hostAddr;

            return (
              <div
                key={item.id}
                className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-card/40 hover:bg-muted/30 hover:border-border transition-all duration-150 group"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.osName ? (
                    <OsIcon os={item.osName} size="md" className="shadow-xs shrink-0" />
                  ) : (
                    <div className="flex size-8 items-center justify-center rounded-lg bg-secondary text-primary border border-border/40 shrink-0">
                      {isSftp ? (
                        <FolderInput className="w-4 h-4" />
                      ) : (
                        <Server className="w-4 h-4" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {displayTitle}
                      </span>
                      {isSftp && (
                        <span className="text-[9px] font-semibold tracking-wide uppercase px-1.5 py-0.2 rounded bg-primary/15 text-primary border border-primary/20">
                          SFTP
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground font-mono truncate">
                      {item.username || "root"}@{hostAddr}
                      {item.port && item.port !== 22 ? `:${item.port}` : ""}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectHost(item)}
                  disabled={Boolean(connectingHostId)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer ${
                    isConnecting
                      ? "bg-primary/20 text-primary border border-primary/30"
                      : "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  {isConnecting ? (
                    <>
                      <div className="w-3 h-3 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                      <span>Connecting...</span>
                    </>
                  ) : (
                    <>
                      <span>Connect</span>
                      <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                    </>
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
