import React from "react";
import { X } from "lucide-react";
import { motion } from "motion/react";
import { Tab } from "../types";

export const TerminalBadge: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <div
    style={{ width: size, height: size }}
    className="bg-neutral-700/80 rounded-[4px] flex items-center justify-center shrink-0 border border-white/10"
  >
    <span className="text-[9px] font-mono font-bold text-neutral-200 leading-none">
      &gt;_
    </span>
  </div>
);

interface TabItemProps {
  tab: Tab;
  isActive: boolean;
  targetWidth: number;
  onSelect: (id: string) => void;
  onClose: (id: string, e: React.MouseEvent) => void;
}

export const TabItem = React.forwardRef<HTMLDivElement, TabItemProps>(
  ({ tab, isActive, targetWidth, onSelect, onClose }, ref) => {
    return (
      <motion.div
        ref={ref}
        layout
        role="tab"
        aria-selected={isActive}
        data-no-drag="true"
        initial={{ opacity: 0, width: 0, scale: 0.9 }}
        animate={{
          opacity: 1,
          width: targetWidth,
          scale: 1,
        }}
        exit={{
          opacity: 0,
          width: 0,
          scale: 0.9,
        }}
        transition={{
          type: "spring",
          stiffness: 450,
          damping: 32,
          mass: 0.8,
        }}
        onMouseDown={(e) => {
          // Prevent window dragging from initiating on tab click
          e.stopPropagation();
        }}
        onClick={() => onSelect(tab.id)}
        className={`
          group relative h-[30px] flex items-center justify-between select-none cursor-pointer rounded-lg shrink-0 overflow-hidden
          px-2 transition-colors duration-150
          ${
            isActive
              ? "bg-white/[0.10] border border-white/[0.08] shadow-sm text-white"
              : "bg-white/[0.04] hover:bg-white/[0.08] border border-transparent hover:border-white/[0.05] text-neutral-400 hover:text-neutral-200"
          }
        `}
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        {/* Left: Terminal Icon Badge */}
        <div className="flex items-center gap-2 min-w-0 flex-1 mr-1">
          <div className="shrink-0">
            <TerminalBadge size={16} />
          </div>
          <span
            className={`text-xs font-medium truncate ${
              isActive ? "text-white" : "text-neutral-300"
            }`}
          >
            {tab.title}
          </span>
        </div>

        {/* Right: Close button (X) */}
        <button
          type="button"
          data-no-drag="true"
          title="Close tab"
          aria-label="Close tab"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onClose(tab.id, e);
          }}
          className={`
            p-0.5 rounded transition-all shrink-0 hover:bg-white/20 hover:text-white
            ${
              isActive
                ? "text-neutral-400 hover:text-white opacity-100"
                : targetWidth < 85
                ? "absolute right-1 text-neutral-300 bg-neutral-800/90 shadow-sm opacity-0 group-hover:opacity-100"
                : "text-neutral-400 opacity-0 group-hover:opacity-100"
            }
          `}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <X size={13} strokeWidth={2.2} />
        </button>
      </motion.div>
    );
  }
);

TabItem.displayName = "TabItem";
