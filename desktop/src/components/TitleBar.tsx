import React, { useRef, useState, useEffect } from "react";
import { Home, Folder, Plus, PanelRight } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence, motion, Reorder } from "motion/react";
import { Tab } from "../types";
import { TabItem } from "./TabItem";
import { WindowControls } from "./WindowControls";

const appWindow = getCurrentWindow();
const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

// Tab sizing thresholds (in pixels)
const PREFERRED_ACTIVE = 200;
const PREFERRED_INACTIVE = 130;
const MIN_ACTIVE = 100;
const MIN_INACTIVE = 68;
const TAB_GAP = 6;
const PLUS_BUTTON_WIDTH = 28;
const PLUS_GAP = 6;
const TOGGLE_BUTTON_WIDTH = 28;
const TOGGLE_GAP = 6;
const MIN_DRAG_BUFFER = 8; // Minimal buffer to allow tabs to use full titlebar width
const FIXED_DEFAULT_TABS_WIDTH = 205; // Home tab + File Transfer tab + gaps + divider
const WINDOW_CONTROLS_WIDTH = isMac ? 0 : 138; // 3 x 46px buttons on Windows

interface TitleBarProps {
  tabs: Tab[];
  activeTabId: string;
  isFullscreen: boolean;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string, e: React.MouseEvent) => void;
  onRenameTab?: (id: string, newTitle: string) => void;
  onReorderTabs: (tabs: Tab[]) => void;
  onNewTab: () => void;
  isTerminalSidebarOpen?: boolean;
  onToggleTerminalSidebar?: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  tabs,
  activeTabId,
  isFullscreen,
  onSelectTab,
  onCloseTab,
  onRenameTab,
  onReorderTabs,
  onNewTab,
  isTerminalSidebarOpen,
  onToggleTerminalSidebar,
}) => {
  const headerRef = useRef<HTMLElement>(null);
  const [headerWidth, setHeaderWidth] = useState<number>(800);
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLDivElement>(null);

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const isTerminal = activeTab?.type === "terminal";

  // Measure titlebar width in real-time on window resize
  useEffect(() => {
    if (!headerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setHeaderWidth(entry.contentRect.width);
      }
    });
    observer.observe(headerRef.current);
    return () => observer.disconnect();
  }, []);

  // Compute available space for tabs using reclaimed right-side width
  const trafficLightsWidth = isMac ? (isFullscreen ? 10 : 78) : 0;
  const paddingLeft = 12;
  const paddingRight = isMac ? 12 : 0;
  const paddingX = paddingLeft + paddingRight;
  const toggleWidth = isTerminal ? TOGGLE_BUTTON_WIDTH + TOGGLE_GAP : 0;
  const fixedOverhead =
    trafficLightsWidth +
    FIXED_DEFAULT_TABS_WIDTH +
    paddingX +
    PLUS_BUTTON_WIDTH +
    PLUS_GAP +
    toggleWidth +
    WINDOW_CONTROLS_WIDTH +
    MIN_DRAG_BUFFER;
  const availableTabsWidth = Math.max(80, headerWidth - fixedOverhead);

  const N = tabs.length;
  const inactiveCount = Math.max(0, N - 1);
  const totalGaps = Math.max(0, N - 1) * TAB_GAP;

  const totalPreferred =
    PREFERRED_ACTIVE + inactiveCount * PREFERRED_INACTIVE + totalGaps;
  const totalMinimum = MIN_ACTIVE + inactiveCount * MIN_INACTIVE + totalGaps;

  let activeTabWidth = PREFERRED_ACTIVE;
  let inactiveTabWidth = PREFERRED_INACTIVE;

  if (totalPreferred <= availableTabsWidth) {
    // 1. Comfortable zone: Full preferred widths
    activeTabWidth = PREFERRED_ACTIVE;
    inactiveTabWidth = PREFERRED_INACTIVE;
  } else if (totalMinimum <= availableTabsWidth) {
    // 2. Dynamic shrink zone: Gracefully compress tabs down to their limit
    const t =
      (availableTabsWidth - totalMinimum) /
      Math.max(1, totalPreferred - totalMinimum);
    activeTabWidth = Math.round(
      MIN_ACTIVE + (PREFERRED_ACTIVE - MIN_ACTIVE) * t
    );
    inactiveTabWidth = Math.round(
      MIN_INACTIVE + (PREFERRED_INACTIVE - MIN_INACTIVE) * t
    );
  } else {
    // 3. Limit reached: Clamp at minimum size and activate horizontal scroll
    activeTabWidth = MIN_ACTIVE;
    inactiveTabWidth = MIN_INACTIVE;
  }

  const currentTabsTotalWidth =
    N === 0 ? 0 : activeTabWidth + inactiveCount * inactiveTabWidth + totalGaps;
  const tabsContainerMaxWidth = Math.min(
    availableTabsWidth,
    currentTabsTotalWidth
  );

  // Auto-scroll active tab into view when active tab changes or new tab is added
  useEffect(() => {
    if (activeTabRef.current) {
      activeTabRef.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [activeTabId, tabs.length]);

  // Track scroll overflow for subtle edge fade indicators
  const checkScroll = () => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll - el.scrollLeft > 2);
  };

  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    checkScroll();
    el.addEventListener("scroll", checkScroll, { passive: true });
    return () => el.removeEventListener("scroll", checkScroll);
  }, [tabs, activeTabId, headerWidth, activeTabWidth, inactiveTabWidth]);

  // Translate standard mouse wheel vertical scrolling to horizontal scroll without boundary jitter
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = tabsScrollRef.current;
    if (!el) return;

    const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (delta === 0) return;

    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) return;

    const current = el.scrollLeft;
    const next = Math.max(0, Math.min(maxScroll, current + delta));

    // Clamp and only update if value actually changes to eliminate edge flicker
    if (next !== current) {
      el.scrollLeft = next;
      checkScroll();
    }
  };

  const isTogglingRef = useRef(false);
  const dragTrackingRef = useRef<{
    startX: number;
    startY: number;
    cleanup?: () => void;
  } | null>(null);

  // Clean up any active window drag tracking listeners on unmount
  useEffect(() => {
    return () => {
      dragTrackingRef.current?.cleanup?.();
    };
  }, []);

  const toggleMaximizeSafely = async () => {
    if (isTogglingRef.current) return;
    isTogglingRef.current = true;
    try {
      await appWindow.toggleMaximize();
    } catch (err) {
      console.error("Failed to toggle maximize:", err);
    } finally {
      setTimeout(() => {
        isTogglingRef.current = false;
      }, 120);
    }
  };

  const DRAG_THRESHOLD = 14;

  const handleMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-drag="true"], button, [role="tab"]')) {
      return;
    }

    if (isMac && !isFullscreen) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (e.clientX - rect.left < 80) {
        return;
      }
    }

    // Double-click / rapid multi-click path (detail >= 2):
    // Cancel pending drag tracking immediately and toggle maximize
    if (e.detail >= 2) {
      dragTrackingRef.current?.cleanup?.();
      e.preventDefault();
      toggleMaximizeSafely();
      return;
    }

    dragTrackingRef.current?.cleanup?.();

    const startX = e.clientX;
    const startY = e.clientY;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaY = moveEvent.clientY - startY;
      if (Math.hypot(deltaX, deltaY) >= DRAG_THRESHOLD) {
        cleanup();
        appWindow.startDragging().catch((err) => {
          console.error("Failed to start dragging:", err);
        });
      }
    };

    const onMouseUp = () => {
      cleanup();
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      dragTrackingRef.current = null;
    };

    dragTrackingRef.current = { startX, startY, cleanup };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-drag="true"], button, [role="tab"]')) {
      return;
    }

    if (isMac && !isFullscreen) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (e.clientX - rect.left < 80) {
        return;
      }
    }

    dragTrackingRef.current?.cleanup?.();
    toggleMaximizeSafely();
  };

  return (
    <header
      ref={headerRef}
      className={`custom-titlebar flex items-center h-[40px] relative select-none pl-3 ${
        isTerminal ? "is-terminal" : ""
      } ${
        isMac ? "pr-3" : "pr-0"
      }`}
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      style={{
        paddingLeft: 12,
        paddingRight: isMac ? 12 : 0,
      } as React.CSSProperties}
    >
      {/* 1. Traffic Lights Exclusion Zone (macOS only) */}
      {isMac && (
        <motion.div
          animate={{ width: trafficLightsWidth }}
          transition={{
            type: "spring",
            stiffness: 420,
            damping: 32,
            mass: 0.8,
          }}
          className="shrink-0 h-full pointer-events-none overflow-hidden"
          data-no-drag="true"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        />
      )}

      {/* 2. Permanent Default Tabs (Home & File Transfer) */}
      <div
        className="flex items-center gap-1.5 shrink-0"
        data-no-drag="true"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTabId === "home"}
          data-no-drag="true"
          title="Home"
          onClick={() => onSelectTab("home")}
          className={`
            group h-[28px] flex items-center gap-1.5 px-2.5 rounded-lg select-none cursor-pointer shrink-0 transition-colors duration-150 text-xs font-medium
            ${
              activeTabId === "home"
                ? "bg-white/[0.10] border border-white/[0.08] shadow-sm text-white"
                : isTerminal
                ? "bg-transparent hover:bg-white/[0.05] border border-transparent hover:border-white/[0.05] text-neutral-400 hover:text-neutral-200"
                : "bg-white/[0.04] hover:bg-white/[0.08] border border-transparent hover:border-white/[0.05] text-neutral-400 hover:text-neutral-200"
            }
          `}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <Home size={14} strokeWidth={2} className="shrink-0" />
          <span>Home</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTabId === "file-transfer"}
          data-no-drag="true"
          title="File Transfer"
          onClick={() => onSelectTab("file-transfer")}
          className={`
            group h-[28px] flex items-center gap-1.5 px-2.5 rounded-lg select-none cursor-pointer shrink-0 transition-colors duration-150 text-xs font-medium
            ${
              activeTabId === "file-transfer"
                ? "bg-white/[0.10] border border-white/[0.08] shadow-sm text-white"
                : isTerminal
                ? "bg-transparent hover:bg-white/[0.05] border border-transparent hover:border-white/[0.05] text-neutral-400 hover:text-neutral-200"
                : "bg-white/[0.04] hover:bg-white/[0.08] border border-transparent hover:border-white/[0.05] text-neutral-400 hover:text-neutral-200"
            }
          `}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <Folder size={14} strokeWidth={2} className="shrink-0" />
          <span>File Transfer</span>
        </button>
      </div>

      {/* Subtle Vertical Divider: perfectly centered with equal 6px spacing on both sides */}
      <div className="h-3.5 w-[1px] bg-white/10 mx-1.5 shrink-0" aria-hidden="true" />

      {/* 3. Session Tabs with Dynamic Shrink & Horizontal Scroll */}
      <div className="flex items-center min-w-0 max-w-full">
        {/* Relative container wrapping the scrollable strip and edge fade masks */}
        {tabs.length > 0 && (
          <div
            className="relative flex items-center min-w-0"
            style={{ maxWidth: tabsContainerMaxWidth }}
          >
            {/* Left Fade Mask (Persistent with smooth opacity transition) */}
            <div
              className={`pointer-events-none absolute left-0 top-0 bottom-0 w-5 z-20 bg-gradient-to-r ${
                isTerminal
                  ? "from-[#0c0a09]"
                  : "from-[color-mix(in_oklab,var(--sidebar)_90%,transparent)]"
              } to-transparent rounded-l-lg transition-opacity duration-150 ${
                canScrollLeft ? "opacity-100" : "opacity-0"
              }`}
              aria-hidden="true"
            />

            {/* Horizontally scrollable tab strip */}
            <Reorder.Group
              as="div"
              axis="x"
              values={tabs}
              onReorder={onReorderTabs}
              ref={tabsScrollRef}
              onWheel={handleWheel}
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 [overscroll-behavior-x:contain]"
            >
              <AnimatePresence mode="popLayout" initial={false}>
                {tabs.map((tab) => {
                  const isActive = tab.id === activeTabId;
                  const canDrag = tabs.length > 1;
                  const itemWidth =
                    tabs.length === 1
                      ? activeTabWidth
                      : isActive
                      ? activeTabWidth
                      : inactiveTabWidth;
                  return (
                    <TabItem
                      key={tab.id}
                      ref={isActive ? activeTabRef : undefined}
                      tab={tab}
                      isActive={isActive}
                      isTerminalMode={isTerminal}
                      targetWidth={itemWidth}
                      canDrag={canDrag}
                      dragConstraints={tabsScrollRef}
                      onSelect={onSelectTab}
                      onClose={onCloseTab}
                      onRename={onRenameTab}
                    />
                  );
                })}
              </AnimatePresence>
            </Reorder.Group>

            {/* Right Fade Mask (Persistent with smooth opacity transition) */}
            <div
              className={`pointer-events-none absolute right-0 top-0 bottom-0 w-5 z-20 bg-gradient-to-l ${
                isTerminal
                  ? "from-[#0c0a09]"
                  : "from-[color-mix(in_oklab,var(--sidebar)_90%,transparent)]"
              } to-transparent rounded-r-lg transition-opacity duration-150 ${
                canScrollRight ? "opacity-100" : "opacity-0"
              }`}
              aria-hidden="true"
            />
          </div>
        )}

        {/* Plus (+) Button: Pinned adjacent to tabs, always accessible */}
        <motion.button
          layout
          type="button"
          data-no-drag="true"
          title={isMac ? "New Tab (⌘T)" : "New Tab (Ctrl+T)"}
          aria-label="New Tab"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onNewTab();
          }}
          transition={{
            type: "spring",
            stiffness: 450,
            damping: 32,
            mass: 0.8,
          }}
          className={`w-[28px] h-[28px] flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/[0.08] rounded-lg transition-colors cursor-pointer shrink-0 ${
            tabs.length > 0 ? "ml-1.5" : ""
          }`}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <Plus size={15} strokeWidth={2.2} />
        </motion.button>
      </div>

      {/* 4. Window Drag Region on the remaining right side */}
      <div className="flex-1 min-w-[8px] h-full" />

      {/* 5. Terminal Sidebar Toggle Button */}
      {isTerminal && (
        <div
          className="flex items-center shrink-0 mr-1"
          data-no-drag="true"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <button
            type="button"
            data-no-drag="true"
            title={isTerminalSidebarOpen ? "Hide Sidebar" : "Show Sidebar"}
            aria-label="Toggle Terminal Sidebar"
            onClick={onToggleTerminalSidebar}
            className={`
              w-[28px] h-[28px] flex items-center justify-center rounded-lg transition-colors cursor-pointer
              ${
                isTerminalSidebarOpen
                  ? "bg-white/[0.12] text-white border border-white/[0.10] shadow-sm"
                  : "text-neutral-400 hover:text-white hover:bg-white/[0.08] border border-transparent"
              }
            `}
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            <PanelRight size={15} strokeWidth={2} />
          </button>
        </div>
      )}

      {/* 6. Window Controls (Windows / non-macOS) */}
      {!isMac && <WindowControls />}
    </header>
  );
};
