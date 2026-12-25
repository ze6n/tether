import React, { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Tab } from "./types";
import { TitleBar } from "./components/TitleBar";
import "./App.css";

const appWindow = getCurrentWindow();

function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("home");
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    invoke("show_traffic_lights").catch((e) =>
      console.error("Failed to show traffic lights on mount:", e)
    );
    appWindow.isFullscreen().then(setIsFullscreen).catch(console.error);
    const unlistenFsPromise = appWindow.listen<boolean>("fullscreen-changed", (e) => {
      setIsFullscreen(e.payload);
    });
    return () => {
      unlistenFsPromise.then((fn) => fn());
    };
  }, []);

  const handleNewTab = useCallback(() => {
    const newId = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, { id: newId, title: "New Tab", type: "new-tab" }]);
    setActiveTabId(newId);
  }, []);

  const closeTabById = useCallback((id: string) => {
    if (id === "home" || id === "file-transfer") return;
    setTabs((prev) => {
      const filtered = prev.filter((t) => t.id !== id);
      if (filtered.length === 0) {
        setActiveTabId("home");
        return [];
      }
      setActiveTabId((current) => {
        if (current === id) {
          const idx = prev.findIndex((t) => t.id === id);
          const next = idx > 0 ? prev[idx - 1] : filtered[0];
          return next ? next.id : "home";
        }
        return current;
      });
      return filtered;
    });
  }, []);

  const handleCloseTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    closeTabById(id);
  };

  const handleTitleChange = useCallback((id: string, title: string) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, title } : t)));
  }, []);

  return (
    <div className="window-frame">
      <TitleBar
        tabs={tabs}
        activeTabId={activeTabId}
        isFullscreen={isFullscreen}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onRenameTab={handleTitleChange}
        onReorderTabs={setTabs}
        onNewTab={handleNewTab}
      />
      <main className="main-content bg-background text-foreground relative w-full h-full overflow-hidden" />
    </div>
  );
}

export default App;
