import React, { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DirectoryListing, LocalFileItem } from "../../types";
import { Breadcrumbs } from "./Breadcrumbs";
import { FinderListView } from "./FinderListView";
import { getDragSession, clearDragSession, DragItemDescriptor } from "./dragStore";

interface LeftFileManagerProps {
  onDropFromRemote?: (items: DragItemDescriptor[], localDir: string) => void;
  onDragStartLocal?: (items: LocalFileItem[], e: React.DragEvent) => void;
  onCurrentPathChange?: (path: string) => void;
  refreshKey?: number;
  isDropTarget?: boolean;
}

export const LeftFileManager: React.FC<LeftFileManagerProps> = ({
  onDropFromRemote,
  onDragStartLocal,
  onCurrentPathChange,
  refreshKey,
  isDropTarget = false,
}) => {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchDir = useCallback(
    async (path?: string, hidden: boolean = false) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await invoke<DirectoryListing>("fs_list_directory", {
          path: path || null,
          showHidden: hidden,
        });
        setListing(res);
        onCurrentPathChange?.(res.current_path);
        return res;
      } catch (err: any) {
        console.error("Failed to read directory:", err);
        setErrorMsg(
          typeof err === "string" ? err : err.message || "Failed to read directory"
        );
        return null;
      } finally {
        setLoading(false);
      }
    },
    [onCurrentPathChange]
  );

  // Initialize at User Home Directory (~)
  useEffect(() => {
    fetchDir(undefined, false).then((res) => {
      if (res) {
        setHistory([res.current_path]);
        setHistoryIdx(0);
      }
    });
  }, [fetchDir]);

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
    if (!listing) return;
    const newPath =
      listing.current_path === "/"
        ? `/${name}`
        : `${listing.current_path.replace(/\/+$/, "")}/${name}`;
    try {
      await invoke("fs_create_directory", { path: newPath });
      await fetchDir(listing.current_path, showHidden);
    } catch (err: any) {
      console.error("Failed to create folder:", err);
      setErrorMsg(typeof err === "string" ? err : err.message || "Failed to create folder");
      throw err;
    }
  };

  const handleDeleteItem = async (item: LocalFileItem) => {
    if (!listing) return;
    try {
      await invoke("fs_delete_path", { path: item.path });
      await fetchDir(listing.current_path, showHidden);
    } catch (err: any) {
      console.error("Failed to delete item:", err);
      setErrorMsg(typeof err === "string" ? err : err.message || "Failed to delete item");
      throw err;
    }
  };

  const handleRenameItem = async (item: LocalFileItem, newName: string) => {
    if (!listing) return;
    const parent =
      listing.current_path === "/"
        ? ""
        : listing.current_path.replace(/\/+$/, "");
    const newPath = `${parent}/${newName}`;
    try {
      await invoke("fs_rename", { oldPath: item.path, newPath });
      await fetchDir(listing.current_path, showHidden);
    } catch (err: any) {
      console.error("Failed to rename item:", err);
      setErrorMsg(typeof err === "string" ? err : err.message || "Failed to rename item");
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

  const handleOpenItem = (item: LocalFileItem) => {
    if (item.is_dir) {
      navigateTo(item.path);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!listing) return;

    // 1. In-memory drag session (immune to WebKit pasteboard stripping)
    const session = getDragSession();
    if (session && session.sourcePane === "remote" && session.items.length > 0) {
      onDropFromRemote?.(session.items, listing.current_path);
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
          onDropFromRemote?.(items, listing.current_path);
          return;
        }
      }
    } catch (err) {
      console.error("LeftFileManager: Failed to parse fallback drop payload", err);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-foreground overflow-hidden select-none">
      {/* Top Breadcrumb Bar */}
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

      {/* Finder List Mode Table */}
      <FinderListView
        items={listing?.items || []}
        icons={listing?.icons}
        loading={loading}
        onOpenItem={handleOpenItem}
        paneType="local"
        isDropTarget={isDropTarget}
        onDragStartItems={onDragStartLocal}
        onDropOnPane={handleDrop}
        onRefresh={handleRefresh}
        onCreateFolder={handleCreateFolder}
        onDeleteItem={handleDeleteItem}
        onRenameItem={handleRenameItem}
      />
    </div>
  );
};
