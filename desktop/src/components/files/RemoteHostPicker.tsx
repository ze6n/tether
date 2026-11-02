import React, { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { StoredHost, HostOsDetectedPayload } from "../../types";
import { OsIcon } from "../OsIcon";
import { Search, Server, ArrowRight, RefreshCw } from "lucide-react";

interface RemoteHostPickerProps {
  onSelectHost: (host: StoredHost) => void;
  connectingHostId?: string | null;
  onNavigateToHosts?: () => void;
}

export const RemoteHostPicker: React.FC<RemoteHostPickerProps> = ({
  onSelectHost,
  connectingHostId,
  onNavigateToHosts,
}) => {
  const [hosts, setHosts] = useState<StoredHost[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  const loadHosts = async () => {
    setLoading(true);
    try {
      const data = await invoke<StoredHost[]>("get_hosts");
      setHosts(data || []);
    } catch (err) {
      console.error("Failed to load hosts:", err);
      setHosts([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHosts();

    const unlistenPromise = listen<HostOsDetectedPayload>(
      "host-os-detected",
      (event) => {
        const { hostId, osName } = event.payload;
        if (hostId && osName) {
          setHosts((prev) =>
            prev.map((h) => (h.id === hostId ? { ...h, osName } : h))
          );
        }
      }
    );

    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  const filteredHosts = hosts.filter((h) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    const labelMatch = h.label?.toLowerCase().includes(q);
    const userMatch = h.username?.toLowerCase().includes(q);
    return Boolean(labelMatch || userMatch);
  });

  return (
    <div className="flex flex-col h-full w-full bg-background text-foreground select-none overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-border/50 bg-card/20">
        <div className="flex items-center gap-2">
          <Server className="w-4 h-4 text-primary" />
          <span className="text-xs font-semibold tracking-wide text-foreground">
            Connect to Remote Server
          </span>
        </div>
        <button
          type="button"
          onClick={loadHosts}
          title="Refresh saved hosts"
          className="p-1 hover:bg-muted/40 rounded text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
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
            placeholder="Filter hosts by name or user..."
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
        ) : filteredHosts.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-56 text-muted-foreground gap-3 text-center px-4">
            <Server className="w-8 h-8 opacity-30 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground/80">
                {searchQuery ? "No matching hosts found" : "No saved hosts available"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {searchQuery
                  ? "Try checking your search query or clear the filter"
                  : "Add your server in the Hosts dashboard to start transferring files"}
              </p>
            </div>
            {onNavigateToHosts && !searchQuery && (
              <button
                type="button"
                onClick={onNavigateToHosts}
                className="mt-1 px-3 py-1.5 text-xs font-medium bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors cursor-pointer"
              >
                Go to Hosts Dashboard
              </button>
            )}
          </div>
        ) : (
          filteredHosts.map((host) => {
            const isConnecting = connectingHostId === host.id;
            return (
              <div
                key={host.id}
                className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-card/40 hover:bg-muted/30 hover:border-border transition-all duration-150 group"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <OsIcon os={host.osName} size="md" className="shadow-xs shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {host.label || "Unnamed Server"}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground font-mono truncate">
                      {host.username || "root"}{host.port && host.port !== 22 ? ` :${host.port}` : ""}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectHost(host)}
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
