import React, { useState, useEffect, useRef } from "react";
import { Terminal, Search } from "lucide-react";

interface NewTabSearchProps {
  onSelectLocalTerminal?: () => void;
}

export const NewTabSearch: React.FC<NewTabSearchProps> = ({
  onSelectLocalTerminal,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-focus on mount
  useEffect(() => {
    inputRef.current?.focus();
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

  // Filter items: for now, only "Local Terminal"
  const matches = "local terminal".includes(query.trim().toLowerCase());

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && matches) {
      e.preventDefault();
      onSelectLocalTerminal?.();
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
          placeholder="Search hosts or tabs"
          className="flex-1 bg-transparent border-none outline-none text-sm text-white placeholder:text-neutral-500 font-normal"
        />
      </div>

      {/* 2. Search Results Card */}
      {matches ? (
        <div className="w-full mt-2.5 bg-[#141211]/85 border border-white/[0.08] rounded-xl p-1.5 shadow-2xl backdrop-blur-md">
          <div
            role="button"
            tabIndex={0}
            onClick={() => onSelectLocalTerminal?.()}
            onMouseEnter={() => setSelectedIndex(0)}
            className={`
              w-full flex items-center px-3 py-2 rounded-lg cursor-pointer transition-colors duration-150 select-none
              ${selectedIndex === 0 ? "bg-white/[0.08] text-white" : "text-neutral-300 hover:bg-white/[0.05]"}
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
        </div>
      ) : query.trim() !== "" ? (
        <div className="w-full mt-2.5 bg-[#141211]/85 border border-white/[0.08] rounded-xl py-6 px-4 text-center text-xs text-neutral-400 shadow-2xl backdrop-blur-md">
          No matching connections or commands found
        </div>
      ) : null}
    </div>
  );
};
