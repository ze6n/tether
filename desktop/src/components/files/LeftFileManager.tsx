import React, { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DirectoryListing, LocalFileItem } from "../../types";
import { Breadcrumbs } from "./Breadcrumbs";
import { FinderListView } from "./FinderListView";

export const LeftFileManager: React.FC = () => {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [showHidden, setShowHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchDir = useCallback(async (path?: string, hidden: boolean = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await invoke<DirectoryListing>("fs_list_directory", {
        path: path || null,
        showHidden: hidden,
      });
      setListing(res);
      return res;
    } catch (err: any) {
      console.error("Failed to read directory:", err);
      setErrorMsg(typeof err === "string" ? err : err.message || "Failed to read directory");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // Initialize at User Home Directory (~)
  useEffect(() => {
    fetchDir(undefined, false).then((res) => {
      if (res) {
        setHistory([res.current_path]);
        setHistoryIdx(0);
      }
    });
  }, [fetchDir]);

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
      />
    </div>
  );
};
