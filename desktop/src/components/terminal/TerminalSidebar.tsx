import React, { useState } from "react";
import { Clock, Search, X } from "lucide-react";

interface TerminalSidebarProps {
  tabId: string;
  hostId?: string;
  onInsertCommand?: (command: string) => void;
  onClose?: () => void;
}

export const TerminalSidebar: React.FC<TerminalSidebarProps> = ({
  onClose,
}) => {
  const [searchQuery, setSearchQuery] = useState("");

  return (
    <div className="flex flex-col h-full w-full bg-transparent select-none text-neutral-300">
      {/* 1. Header with Clock icon and Close button */}
      <div className="flex items-center justify-between px-3 pt-2.5 pb-2 border-b border-white/[0.06]">
        <div
          className="p-1.5 rounded-md bg-white/10 text-white shadow-sm"
          title="Command History"
          aria-label="Command History"
        >
          <Clock size={16} strokeWidth={2} />
        </div>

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
        <div className="p-3 text-xs text-neutral-400">
          {/* Command history list will be mounted here */}
        </div>
      </div>
    </div>
  );
};
