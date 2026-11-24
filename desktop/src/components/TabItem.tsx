import React, { useState, useRef, useEffect } from "react";
import { X, Pencil } from "lucide-react";
import { Reorder } from "motion/react";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "ui";
import { Tab } from "../types";
import { OsIcon } from "./OsIcon";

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
  isTerminalMode?: boolean;
  targetWidth: number;
  canDrag?: boolean;
  dragConstraints?: React.RefObject<HTMLDivElement | null>;
  onSelect: (id: string) => void;
  onClose: (id: string, e: React.MouseEvent) => void;
  onRename?: (id: string, newTitle: string) => void;
}

export const TabItem = React.forwardRef<HTMLDivElement, TabItemProps>(
  (
    {
      tab,
      isActive,
      isTerminalMode,
      targetWidth,
      canDrag = false,
      dragConstraints,
      onSelect,
      onClose,
      onRename,
    },
    ref
  ) => {
    const [isEditing, setIsEditing] = useState(false);
    const [editTitle, setEditTitle] = useState(tab.title);
    const inputRef = useRef<HTMLInputElement>(null);

    // Keep editTitle synchronized if external tab title updates and not editing
    useEffect(() => {
      if (!isEditing) {
        setEditTitle(tab.title);
      }
    }, [tab.title, isEditing]);

    // Focus and select text when entering edit mode
    useEffect(() => {
      if (isEditing) {
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    }, [isEditing]);

    const handleFinishEditing = (commit: boolean) => {
      if (!isEditing) return;
      if (commit) {
        const trimmed = editTitle.trim();
        if (trimmed && trimmed !== tab.title) {
          onRename?.(tab.id, trimmed);
        } else {
          setEditTitle(tab.title);
        }
      } else {
        setEditTitle(tab.title);
      }
      setIsEditing(false);
    };

    return (
      <ContextMenu>
        <Reorder.Item
          as="div"
          value={tab}
          id={tab.id}
          ref={ref}
          layout={canDrag ? true : undefined}
          drag={canDrag ? "x" : false}
          dragListener={canDrag && !isEditing}
          dragConstraints={dragConstraints}
          dragElastic={0}
          dragMomentum={false}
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
          whileDrag={
            canDrag
              ? {
                  scale: 1.02,
                  zIndex: 50,
                  boxShadow: "0 8px 20px rgba(0,0,0,0.45)",
                }
              : undefined
          }
          transition={{
            type: "spring",
            stiffness: 450,
            damping: 32,
            mass: 0.8,
          }}
          onPointerDown={(e) => {
            if (e.button === 0 && !isActive && !isEditing) {
              onSelect(tab.id);
            }
          }}
          onMouseDown={(e) => {
            // Prevent window dragging from initiating on tab click
            e.stopPropagation();
          }}
          onClick={() => {
            if (!isEditing) {
              onSelect(tab.id);
            }
          }}
          className={`
            group relative h-[28px] flex items-center justify-between select-none cursor-pointer ${
              canDrag ? "active:cursor-grabbing" : ""
            } rounded-lg shrink-0 overflow-hidden
            px-2 transition-colors duration-150
            ${
              isActive
                ? isTerminalMode
                  ? "bg-[#1c1917] border border-white/10 shadow-sm text-white"
                  : "bg-white/[0.10] border border-white/[0.08] shadow-sm text-white"
                : isTerminalMode
                ? "bg-transparent hover:bg-white/[0.05] border border-transparent hover:border-white/[0.05] text-neutral-400 hover:text-neutral-200"
                : "bg-white/[0.04] hover:bg-white/[0.08] border border-transparent hover:border-white/[0.05] text-neutral-400 hover:text-neutral-200"
            }
          `}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <ContextMenuTrigger
            data-no-drag="true"
            onContextMenu={() => {
              if (!isActive) {
                onSelect(tab.id);
              }
            }}
            className="flex items-center justify-between w-full h-full min-w-0"
          >
            {/* Left: Terminal Icon Badge / OS Badge and Tab Title / Input */}
            <div className="flex items-center gap-2 min-w-0 flex-1 mr-1">
              <div className="shrink-0 flex items-center justify-center">
                {tab.osName ? (
                  <OsIcon os={tab.osName} size="xs" />
                ) : (
                  <TerminalBadge size={16} />
                )}
              </div>
              {isEditing ? (
                <input
                  ref={inputRef}
                  type="text"
                  value={editTitle}
                  data-no-drag="true"
                  onChange={(e) => setEditTitle(e.target.value)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") {
                      handleFinishEditing(true);
                    } else if (e.key === "Escape") {
                      handleFinishEditing(false);
                    }
                  }}
                  onBlur={() => handleFinishEditing(true)}
                  className="w-full bg-transparent text-xs font-medium text-white p-0 m-0 border-none outline-none ring-0 focus:outline-none focus:ring-0 focus:border-none shadow-none min-w-0"
                  style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                />
              ) : (
                <span
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setIsEditing(true);
                  }}
                  title={tab.title}
                  className={`text-xs font-medium truncate ${
                    isActive ? "text-white" : "text-neutral-300"
                  }`}
                >
                  {tab.title}
                </span>
              )}
            </div>

            {/* Right: Close button (X) */}
            <button
              type="button"
              data-no-drag="true"
              title="Close tab"
              aria-label="Close tab"
              onPointerDown={(e) => e.stopPropagation()}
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
          </ContextMenuTrigger>
        </Reorder.Item>

        {/* Custom Context Menu on Right Click */}
        <ContextMenuContent>
          <ContextMenuItem
            onClick={() => {
              setIsEditing(true);
              setEditTitle(tab.title);
            }}
          >
            <Pencil size={13} strokeWidth={2} />
            <span>Rename</span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            onClick={(e) => {
              onClose(tab.id, e as unknown as React.MouseEvent);
            }}
          >
            <X size={13} strokeWidth={2} />
            <span>Close</span>
            <ContextMenuShortcut>⌘W</ContextMenuShortcut>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  }
);

TabItem.displayName = "TabItem";
