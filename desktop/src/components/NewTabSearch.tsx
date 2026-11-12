import React, { useState, useEffect, useRef } from "react";
import { Terminal, Search, Server } from "lucide-react";
import { loadSavedHosts } from "./dashboard/HostsView";
import type { StoredHost } from "../types";

interface NewTabSearchProps {
  onSelectLocalTerminal?: () => void;
  onSelectHost?: (host: StoredHost) => void;
}

type SearchItem =
  | { type: "local"; title: string }
  | { type: "host"; host: StoredHost };

export const NewTabSearch: React.FC<NewTabSearchProps> = ({
  onSelectLocalTerminal,
  onSelectHost,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [hosts, setHosts] = useState<StoredHost[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-focus on mount & load saved terminal hosts
  useEffect(() => {
    inputRef.current?.focus();
    loadSavedHosts().then(setHosts).catch(console.error);
  }, []);

  // Global shortcut: ⌘+K (or Ctrl+K) to focus search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "k" || e.code === "KeyK")) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Filter items: "Local Terminal" + matching hosts
  const trimmed = query.trim().toLowerCase();
  const items: SearchItem[] = [];

  if ("local terminal".includes(trimmed)) {
    items.push({ type: "local", title: "Local Terminal" });
  }

  for (const h of hosts) {
    const labelMatch = h.label && h.label.toLowerCase().includes(trimmed);
    const ipMatch = h.ip && h.ip.toLowerCase().includes(trimmed);
    const userMatch = h.username && h.username.toLowerCase().includes(trimmed);
    if (!trimmed || labelMatch || ipMatch || userMatch) {
      items.push({ type: "host", host: h });
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (items.length > 0 ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const current = items[selectedIndex];
      if (current) {
        if (current.type === "local") {
          onSelectLocalTerminal?.();
        } else {
          onSelectHost?.(current.host);
        }
      }
    } else if (e.key === "Escape") {
      setQuery("");
      inputRef.current?.blur();
    }
  };

  return (
    <div className="w-full max-w-xl flex flex-col items-center px-4 animate-in fade-in-50 duration-200">
      {/* 1. Search Input Bar */}
      <div className="w-full relative flex items-center bg-[#141211]/85 hover:bg-[#191615]/90 focus-within:bg-[#191615] border border-white/[0.08] focus-within:border-white/[0.18] rounded-xl px-3.5 h-11 transition-all shadow-lg backdrop-blur-md">
        <Search size={16} className="text-neutral-400 shrink-0 mr-2.5" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Search hosts or commands..."
          className="flex-1 bg-transparent border-none outline-none text-sm text-white placeholder:text-neutral-500 font-normal"
        />
      </div>

      {/* 2. Search Results Card */}
      {items.length > 0 ? (
        <div className="w-full mt-2.5 bg-[#141211]/85 border border-white/[0.08] rounded-xl p-1.5 shadow-2xl backdrop-blur-md max-h-80 overflow-y-auto">
          {items.map((item, index) => {
            const isSelected = selectedIndex === index;

            if (item.type === "local") {
              return (
                <div
                  key="local-terminal"
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectLocalTerminal?.()}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={`
                    w-full flex items-center px-3 py-2 rounded-lg cursor-pointer transition-colors duration-150 select-none
                    ${isSelected ? "bg-white/[0.08] text-white" : "text-neutral-300 hover:bg-white/[0.05]"}
                  `}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-md bg-white/[0.08] border border-white/[0.06] flex items-center justify-center text-neutral-300 shrink-0">
                      <Terminal size={15} strokeWidth={2} />
                    </div>
                    <div className="flex flex-col text-left">
                      <span className="text-xs font-medium text-white tracking-wide">
                        Local Terminal
                      </span>
                    </div>
                  </div>
                </div>
              );
            }

            const host = item.host;
            const title = host.label || host.ip;
            const subtitle = `${host.username ? `${host.username}@` : ""}${host.ip}${host.port && host.port !== 22 ? `:${host.port}` : ""}`;

            return (
              <div
                key={host.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectHost?.(host)}
                onMouseEnter={() => setSelectedIndex(index)}
                className={`
                  w-full flex items-center px-3 py-2 rounded-lg cursor-pointer transition-colors duration-150 select-none
                  ${isSelected ? "bg-white/[0.08] text-white" : "text-neutral-300 hover:bg-white/[0.05]"}
                `}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-7 h-7 rounded-md bg-blue-600/30 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                    <Server size={14} strokeWidth={2} />
                  </div>
                  <div className="flex flex-col text-left truncate">
                    <span className="text-xs font-medium text-white tracking-wide truncate">
                      {title}
                    </span>
                    <span className="text-[10px] text-neutral-400 truncate">
                      {subtitle}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : query.trim() !== "" ? (
        <div className="w-full mt-2.5 bg-[#141211]/85 border border-white/[0.08] rounded-xl py-6 px-4 text-center text-xs text-neutral-400 shadow-2xl backdrop-blur-md">
          No matching connections or commands found
        </div>
      ) : null}
    </div>
  );
};
