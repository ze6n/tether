import React, { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RemoteDirectoryListing, RemoteFileItem, RemoteHostTarget } from "../../types";
import { Breadcrumbs } from "./Breadcrumbs";
import { FinderListView } from "./FinderListView";
import { RemoteHostPicker } from "./RemoteHostPicker";
import { OsIcon } from "../OsIcon";
import { Unplug, ArrowLeftRight } from "lucide-react";
import { getDragSession, clearDragSession, DragItemDescriptor } from "./dragStore";

interface RemoteFileManagerProps {
  connectedHost: RemoteHostTarget | null;
  onConnectHost: (host: RemoteHostTarget) => Promise<boolean>;
  onDisconnectHost: () => void;
  connectingHostId?: string | null;
  onNavigateToHosts?: () => void;
  onDropFromLocal?: (items: DragItemDescriptor[], remoteDir: string) => void;
  onDragStartRemote?: (items: RemoteFileItem[], e: React.DragEvent) => void;
  onCurrentPathChange?: (path: string) => void;
  refreshKey?: number;
  isDropTarget?: boolean;
}

export const RemoteFileManager: React.FC<RemoteFileManagerProps> = ({
  connectedHost,
  onConnectHost,
  onDisconnectHost,
  connectingHostId,
  onNavigateToHosts,
  onDropFromLocal,
  onDragStartRemote,
  onCurrentPathChange,
  refreshKey,
  isDropTarget = false,
}) => {
  const [listing, setListing] = useState<RemoteDirectoryListing | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchDir = useCallback(
    async (path?: string, hidden: boolean = false) => {
      if (!connectedHost) return null;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await invoke<RemoteDirectoryListing>("sftp_list_directory", {
          hostId: connectedHost.id,
          path: path || null,
          showHidden: hidden,
        });
        setListing(res);
        onCurrentPathChange?.(res.current_path);
        return res;
      } catch (err: any) {
        console.error("Failed to read remote directory:", err);
        setErrorMsg(
          typeof err === "string" ? err : err.message || "Failed to read remote directory"
        );
        return null;
      } finally {
        setLoading(false);
      }
    },
    [connectedHost, onCurrentPathChange]
  );

  // When connected host changes or mounts, initialize at remote home directory
  useEffect(() => {
    if (connectedHost) {
      fetchDir(undefined, false).then((res) => {
        if (res) {
          setHistory([res.current_path]);
          setHistoryIdx(0);
        }
      });
    } else {
      setListing(null);
      setHistory([]);
      setHistoryIdx(-1);
      setErrorMsg(null);
      onCurrentPathChange?.("");
    }
  }, [connectedHost, fetchDir, onCurrentPathChange]);

  // Auto-refresh when transfer completes
  useEffect(() => {
    if (refreshKey && refreshKey > 0 && listing) {
      fetchDir(listing.current_path, showHidden);
    }
  }, [refreshKey]);

  const navigateTo = (newPath: string) => {
    if (!newPath || (listing && listing.current_path === newPath)) return;

    fetchDir(newPath, showHidden).then((res) => {
      if (res) {
        const nextHistory = history.slice(0, historyIdx + 1);
        nextHistory.push(res.current_path);
        setHistory(nextHistory);
        setHistoryIdx(nextHistory.length - 1);
      }
    });
  };

  const handleGoBack = () => {
    if (historyIdx > 0) {
      const target = history[historyIdx - 1];
      setHistoryIdx(historyIdx - 1);
      fetchDir(target, showHidden);
    }
  };

  const handleGoUp = () => {
    if (listing?.parent_path) {
      navigateTo(listing.parent_path);
    }
  };

  const handleRefresh = () => {
    if (listing) {
      fetchDir(listing.current_path, showHidden);
    }
  };

  const handleCreateFolder = async (name: string) => {
    if (!listing || !connectedHost) return;
    const newPath =
      listing.current_path === "/"
        ? `/${name}`
        : `${listing.current_path.replace(/\/+$/, "")}/${name}`;
    try {
      await invoke("sftp_create_directory", {
        hostId: connectedHost.id,
        path: newPath,
      });
      await fetchDir(listing.current_path, showHidden);
    } catch (err: any) {
      console.error("Failed to create remote directory:", err);
      setErrorMsg(
        typeof err === "string" ? err : err.message || "Failed to create remote directory"
      );
      throw err;
    }
  };

  const handleDeleteItem = async (item: RemoteFileItem) => {
    if (!listing || !connectedHost) return;
    try {
      await invoke("sftp_delete_path", {
        hostId: connectedHost.id,
        path: item.path,
      });
      await fetchDir(listing.current_path, showHidden);
    } catch (err: any) {
      console.error("Failed to delete remote item:", err);
      setErrorMsg(
        typeof err === "string" ? err : err.message || "Failed to delete remote item"
      );
      throw err;
    }
  };

  const handleRenameItem = async (item: RemoteFileItem, newName: string) => {
    if (!listing || !connectedHost) return;
    const parent =
      listing.current_path === "/"
        ? ""
        : listing.current_path.replace(/\/+$/, "");
    const newPath = `${parent}/${newName}`;
    try {
      await invoke("sftp_rename", {
        hostId: connectedHost.id,
        oldPath: item.path,
        newPath,
      });
      await fetchDir(listing.current_path, showHidden);
    } catch (err: any) {
      console.error("Failed to rename remote item:", err);
      setErrorMsg(
        typeof err === "string" ? err : err.message || "Failed to rename remote item"
      );
      throw err;
    }
  };

  const handleToggleHidden = () => {
    const nextHidden = !showHidden;
    setShowHidden(nextHidden);
    if (listing) {
      fetchDir(listing.current_path, nextHidden);
    }
  };

  const handleOpenItem = (item: RemoteFileItem) => {
    if (item.is_dir) {
      navigateTo(item.path);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!listing) return;

    // 1. In-memory drag session (immune to WebKit pasteboard stripping)
    const session = getDragSession();
    if (session && session.sourcePane === "local" && session.items.length > 0) {
      onDropFromLocal?.(session.items, listing.current_path);
      clearDragSession();
      return;
    }

    // 2. Fallback to standard text/plain JSON
    try {
      const textData = e.dataTransfer.getData("text/plain");
      if (textData) {
        const parsed = JSON.parse(textData);
        const items: DragItemDescriptor[] = Array.isArray(parsed) ? parsed : [parsed];
        if (items.length > 0) {
          onDropFromLocal?.(items, listing.current_path);
          return;
        }
      }
    } catch (err) {
      console.error("RemoteFileManager: Failed to parse fallback drop payload", err);
    }
  };

  // State 1: Host Picker
  if (!connectedHost) {
    return (
      <RemoteHostPicker
        onSelectHost={onConnectHost}
        connectingHostId={connectingHostId}
        onNavigateToHosts={onNavigateToHosts}
      />
    );
  }

  // State 2: Connected Remote Explorer
  return (
    <div className="flex flex-col h-full w-full bg-background text-foreground overflow-hidden select-none">
      {/* Top Connected Session Header */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-card/60 border-b border-border/70 flex-shrink-0 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse flex-shrink-0" />
          <OsIcon os={connectedHost.osName} size="xs" />
          <span className="font-semibold text-foreground truncate">
            {connectedHost.label || "Remote Server"}
          </span>
          <span className="text-muted-foreground text-[11px] font-mono truncate hidden sm:inline">
            ({connectedHost.username || "root"}{connectedHost.port && connectedHost.port !== 22 ? ` :${connectedHost.port}` : ""})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onDisconnectHost}
            className="flex items-center gap-1 px-2 py-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/40 text-[11px] font-medium transition-colors cursor-pointer"
            title="Switch or connect to a different host"
          >
            <ArrowLeftRight className="w-3 h-3" />
            <span>Switch Host</span>
          </button>
          <button
            type="button"
            onClick={onDisconnectHost}
            className="flex items-center gap-1 px-2 py-1 rounded text-destructive/80 hover:text-destructive hover:bg-destructive/10 text-[11px] font-medium transition-colors cursor-pointer"
            title="Disconnect SFTP Session"
          >
            <Unplug className="w-3 h-3" />
            <span>Disconnect</span>
          </button>
        </div>
      </div>

      {/* Breadcrumb Navigation Bar */}
      {listing && (
        <Breadcrumbs
          currentPath={listing.current_path}
          homePath={listing.home_path}
          canGoBack={historyIdx > 0}
          showHidden={showHidden}
          onNavigate={navigateTo}
          onGoBack={handleGoBack}
          onGoUp={handleGoUp}
          onRefresh={handleRefresh}
          onToggleHidden={handleToggleHidden}
        />
      )}

      {/* Error Banner */}
      {errorMsg && (
        <div className="px-4 py-2 bg-destructive/10 border-b border-destructive/20 text-destructive text-xs flex items-center justify-between">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-muted-foreground hover:text-foreground ml-2 text-sm"
          >
            ×
          </button>
        </div>
      )}

      {/* Finder List Mode Table with Native OS Icons */}
      <FinderListView
        items={listing?.items || []}
        icons={listing?.icons}
        loading={loading}
        onOpenItem={handleOpenItem}
        paneType="remote"
        isDropTarget={isDropTarget}
        onDragStartItems={onDragStartRemote}
        onDropOnPane={handleDrop}
        onRefresh={handleRefresh}
        onCreateFolder={handleCreateFolder}
        onDeleteItem={handleDeleteItem}
        onRenameItem={handleRenameItem}
      />
    </div>
  );
};
