import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Clock,
  Search,
  X,
  RotateCw,
  Copy,
  Check,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";

interface TerminalSidebarProps {
  tabId: string;
  hostId?: string;
  isConnected?: boolean;
  onInsertCommand?: (command: string) => void;
  onClose?: () => void;
}

export const TerminalSidebar: React.FC<TerminalSidebarProps> = ({
  tabId,
  hostId,
  isConnected = true,
  onInsertCommand,
  onClose,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const fetchHistory = useCallback(async () => {
    setIsLoading(true);
    try {
      const items = await invoke<string[]>("get_terminal_history", {
        tabId,
        hostId: hostId || null,
      });
      setHistory(items || []);
    } catch (err) {
      console.error("Failed to load terminal history:", err);
      setHistory([]);
    } finally {
      setIsLoading(false);
    }
  }, [tabId, hostId]);

  useEffect(() => {
    if (!hostId || isConnected) {
      fetchHistory();
    } else {
      setIsLoading(true);
    }
  }, [fetchHistory, hostId, isConnected]);

  const filteredHistory = useMemo(() => {
    if (!searchQuery.trim()) return history;
    const q = searchQuery.toLowerCase();
    return history.filter((cmd) => cmd.toLowerCase().includes(q));
  }, [history, searchQuery]);

  const handleCopy = (e: React.MouseEvent, cmd: string, idx: number) => {
    e.stopPropagation();
    invoke("write_clipboard", { text: cmd }).catch(console.error);
    setCopiedIndex(idx);
    setTimeout(() => {
      setCopiedIndex((curr) => (curr === idx ? null : curr));
    }, 1500);
  };

  return (
    <div className="flex flex-col h-full w-full bg-transparent select-none text-neutral-300">
      {/* 1. Header with Clock icon and actions */}
      <div className="flex items-center justify-between px-3 pt-2.5 pb-2 border-b border-white/[0.06]">
        <div
          className="p-1.5 rounded-md bg-white/10 text-white shadow-sm"
          title="Command History"
          aria-label="Command History"
        >
          <Clock size={16} strokeWidth={2} />
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Refresh History"
            aria-label="Refresh History"
            onClick={fetchHistory}
            className="p-1.5 text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.05] rounded-md transition-colors cursor-pointer"
          >
            <RotateCw size={13} className={isLoading ? "animate-spin text-neutral-300" : ""} />
          </button>

          {onClose && (
            <button
              type="button"
              title="Close Sidebar"
              aria-label="Close Sidebar"
              onClick={onClose}
              className="p-1.5 text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.05] rounded-md transition-colors cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* 2. Search bar */}
      <div className="p-3 border-b border-white/[0.06]">
        <div className="relative flex items-center">
          <Search
            size={14}
            className="absolute left-2.5 text-neutral-400 pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search"
            className="w-full pl-8 pr-7 py-1.5 text-xs bg-white/[0.04] border border-white/[0.08] rounded-xl text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-white/20 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 text-neutral-400 hover:text-neutral-200 cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* 3. Content */}
      <div className="flex-1 overflow-y-auto min-h-0 py-1.5 px-2">
        {isLoading && history.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 text-xs text-neutral-500 gap-2">
            <RotateCw size={16} className="animate-spin text-neutral-400" />
            <span>Loading history...</span>
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 text-xs text-neutral-500 text-center px-4">
            {searchQuery ? "No matching commands found" : "No command history available"}
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {filteredHistory.map((cmd, idx) => (
              <div
                key={`${cmd}-${idx}`}
                title={cmd}
                onClick={() => onInsertCommand?.(cmd)}
                className="group flex items-center justify-between px-2.5 py-1.5 rounded-md hover:bg-white/[0.06] transition-colors cursor-pointer min-w-0"
              >
                <span className="font-mono text-xs text-neutral-300 group-hover:text-white truncate flex-1 pr-2">
                  {cmd}
                </span>
                <button
                  type="button"
                  title="Copy command"
                  aria-label="Copy command"
                  onClick={(e) => handleCopy(e, cmd, idx)}
                  className="opacity-0 group-hover:opacity-100 p-1 text-neutral-400 hover:text-neutral-100 hover:bg-white/[0.08] rounded transition-all shrink-0 cursor-pointer"
                >
                  {copiedIndex === idx ? (
                    <Check size={12} className="text-emerald-400" />
                  ) : (
                    <Copy size={12} />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
