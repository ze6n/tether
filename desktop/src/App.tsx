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

  const handleNewTab = () => {
    const newId = `tab-${Date.now()}`;
    const newTab: Tab = {
      id: newId,
      title: "New Tab",
      type: "new-tab",
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
  };

  const closeTabById = useCallback((id: string) => {
    if (id === "home" || id === "file-transfer") return;

    setTabs((prev) => {
      const filtered = prev.filter((t) => t.id !== id);

      if (filtered.length === 0) {
        setActiveTabId("home");
        return [];
      }

      setActiveTabId((currentActive) => {
        if (currentActive === id) {
          const closedIndex = prev.findIndex((t) => t.id === id);
          const nextActive =
            closedIndex > 0 ? prev[closedIndex - 1] : filtered[0];
          return nextActive ? nextActive.id : "home";
        }
        return currentActive;
      });

      return filtered;
    });
  }, []);

  const handleCloseTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    closeTabById(id);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isModifier = e.metaKey || e.ctrlKey;
      if (isModifier && (e.key.toLowerCase() === "w" || e.code === "KeyW")) {
        e.preventDefault();
        if (activeTabId !== "home" && activeTabId !== "file-transfer") {
          closeTabById(activeTabId);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeTabId, closeTabById]);

  return (
    <div className={`window-frame ${isFullscreen ? "is-fullscreen" : ""}`}>
      <TitleBar
        tabs={tabs}
        activeTabId={activeTabId}
        isFullscreen={isFullscreen}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onNewTab={handleNewTab}
      />

      <main className="main-content bg-background text-foreground relative w-full h-full overflow-hidden">
        {activeTabId === "home" && <h1 className="center-text">Home</h1>}
        {activeTabId === "file-transfer" && <h1 className="center-text">File Transfer</h1>}
        {activeTabId !== "home" && activeTabId !== "file-transfer" && (
          <h1 className="center-text">{tabs.find((t) => t.id === activeTabId)?.title || "SSH Client"}</h1>
        )}
      </main>
    </div>
  );
}

export default App;
