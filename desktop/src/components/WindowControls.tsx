import React, { useState, useEffect, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

const appWindow = getCurrentWindow();

export const WindowControls: React.FC = () => {
  const [isMaximized, setIsMaximized] = useState(false);
  const isTogglingRef = useRef(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;

    const checkMaximized = async () => {
      try {
        const maximized = await appWindow.isMaximized();
        setIsMaximized(maximized);
      } catch (err) {
        console.error("Failed to get maximized state:", err);
      }
    };

    checkMaximized();

    appWindow
      .onResized(() => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          checkMaximized();
        }, 150);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch((err) => {
        console.error("Failed to listen to window resize:", err);
      });

    return () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      if (unlisten) unlisten();
    };
  }, []);

  const handleMinimize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await appWindow.minimize();
    } catch (err) {
      console.error("Failed to minimize window:", err);
    }
  };

  const handleToggleMaximize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isTogglingRef.current) return;
    isTogglingRef.current = true;
    try {
      await appWindow.toggleMaximize();
      const maximized = await appWindow.isMaximized();
      setIsMaximized(maximized);
    } catch (err) {
      console.error("Failed to toggle maximize window:", err);
    } finally {
      setTimeout(() => {
        isTogglingRef.current = false;
      }, 120);
    }
  };

  const handleClose = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await appWindow.close();
    } catch (err) {
      console.error("Failed to close window:", err);
    }
  };

  return (
    <div
      className="flex items-center h-full shrink-0 select-none"
      data-no-drag="true"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
    >
      {/* Minimize */}
      <button
        type="button"
        title="Minimize"
        aria-label="Minimize"
        data-no-drag="true"
        onClick={handleMinimize}
        className="w-[46px] h-full m-0 p-0 border-0 outline-none flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/[0.08] active:bg-white/[0.12] transition-colors cursor-pointer"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <svg
          width="10"
          height="1"
          viewBox="0 0 10 1"
          fill="currentColor"
          xmlns="http://www.w3.org/2000/svg"
        >
          <rect width="10" height="1" />
        </svg>
      </button>

      {/* Maximize / Restore */}
      <button
        id="titlebar-maximize"
        type="button"
        title={isMaximized ? "Restore" : "Maximize"}
        aria-label={isMaximized ? "Restore" : "Maximize"}
        data-no-drag="true"
        onClick={handleToggleMaximize}
        className="w-[46px] h-full m-0 p-0 border-0 outline-none flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/[0.08] active:bg-white/[0.12] transition-colors cursor-pointer"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        {isMaximized ? (
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect x="1.5" y="3.5" width="5" height="5" />
            <path d="M3.5 3.5V1.5h5v5H6.5" />
          </svg>
        ) : (
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        )}
      </button>

      {/* Close */}
      <button
        type="button"
        title="Close"
        aria-label="Close"
        data-no-drag="true"
        onClick={handleClose}
        className="w-[46px] h-full m-0 p-0 border-0 outline-none flex items-center justify-center text-neutral-400 hover:text-white hover:bg-[#e81123] active:bg-[#c4101e] transition-colors cursor-pointer"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d="M1 1l8 8M9 1L1 9" />
        </svg>
      </button>
    </div>
  );
};
