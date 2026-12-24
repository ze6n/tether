import React, { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { DiscoveredHost, Tab, StoredHost, HostOsDetectedPayload, HostVerificationRequest, RemoteHostTarget } from "./types";
import { TitleBar } from "./components/TitleBar";
import { NewTabSearch } from "./components/NewTabSearch";
import { TerminalView } from "./components/TerminalView";
import { SshConfigPrompt } from "./components/SshConfigPrompt";
import { DashboardView } from "./components/DashboardView";
import { FileManagerSplitView } from "./components/files/FileManagerSplitView";
import { HostVerificationModal } from "./components/HostVerificationModal";
import { initAutoUpdater } from "./lib/updater";
import "./App.css";

const appWindow = getCurrentWindow();

function App() {
  const [discovery, setDiscovery] = useState<DiscoveredHost | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>("home");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeVerification, setActiveVerification] = useState<HostVerificationRequest | null>(null);
  const [pendingSftpHost, setPendingSftpHost] = useState<RemoteHostTarget | null>(null);
  const [isTerminalSidebarOpen, setIsTerminalSidebarOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem("ssh_client_terminal_sidebar_open") === "true";
    } catch {
      return false;
    }
  });

  const handleToggleTerminalSidebar = useCallback(() => {
    setIsTerminalSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("ssh_client_terminal_sidebar_open", String(next));
      } catch {}
      return next;
    });
  }, []);

  const openFolderTab = useCallback((folderPath: string) => {
    if (!folderPath) return;
    const isUnixRoot = folderPath === "/";
    const isWindowsDriveRoot = /^[a-zA-Z]:[/\\]?$/.test(folderPath);
    const cleanPath = isUnixRoot
      ? "/"
      : isWindowsDriveRoot
      ? `${folderPath[0]}:\\`
      : folderPath.replace(/[/\\]+$/, "");
    const folderName = isUnixRoot
      ? "/"
      : isWindowsDriveRoot
      ? `${folderPath[0]}:\\`
      : cleanPath.split(/[/\\]/).filter(Boolean).pop() || cleanPath || "Terminal";
    const newId = `tab-${Date.now()}`;
    const newTab: Tab = {
      id: newId,
      title: folderName,
      type: "terminal",
      cwd: cleanPath,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
  }, []);

  useEffect(() => {
    const stopUpdater = initAutoUpdater();

    invoke("show_traffic_lights").catch((e) =>
      console.error("Failed to show traffic lights on mount:", e)
    );

    appWindow.isFullscreen().then(setIsFullscreen).catch(console.error);

    const unlistenFsPromise = appWindow.listen<boolean>("fullscreen-changed", (e) => {
      setIsFullscreen(e.payload);
    });

    const unlistenOsPromise = listen<HostOsDetectedPayload>(
      "host-os-detected",
      (event) => {
        const { hostId, osName, tabId } = event.payload;
        if (osName) {
          setTabs((prev) =>
            prev.map((t) => {
              if ((tabId && t.id === tabId) || (hostId && t.hostId === hostId)) {
                return { ...t, osName };
              }
              return t;
            })
          );
        }
      }
    );

    const unlistenVerifyPromise = listen<HostVerificationRequest>(
      "ssh-host-verify-request",
      (event) => {
        setActiveVerification(event.payload);
      }
    );

    let isCancelled = false;
    let unlistenFolderTab: (() => void) | null = null;

    (async () => {
      const unlisten = await listen<string>("open-folder-tab", (event) => {
        if (event.payload) {
          openFolderTab(event.payload);
        }
      });
      if (isCancelled) {
        unlisten();
        return;
      }
      unlistenFolderTab = unlisten;

      try {
        const folder = await invoke<string | null>("get_initial_folder_tab");
        if (!isCancelled && folder) {
          openFolderTab(folder);
        }
      } catch (e) {
        console.error(e);
      }
    })();

    return () => {
      isCancelled = true;
      stopUpdater();
      unlistenFsPromise.then((fn) => fn());
      unlistenOsPromise.then((fn) => fn());
      unlistenVerifyPromise.then((fn) => fn());
      unlistenFolderTab?.();
    };
  }, [openFolderTab]);

  const handleNewTab = useCallback(() => {
    const newId = `tab-${Date.now()}`;
    const newTab: Tab = {
      id: newId,
      title: "New Tab",
      type: "new-tab",
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
  }, []);

  const handleOpenLocalTerminal = () => {
    const id = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, { id, title: "Local Terminal", type: "terminal" }]);
    setActiveTabId(id);
  };

  const handleConnectHost = (host: StoredHost) => {
    const newId = `tab-${Date.now()}`;
    const newTab: Tab = {
      id: newId,
      title: host.label || host.ip,
      type: "terminal",
      hostId: host.id,
      osName: host.osName,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
  };

  const closeTabById = useCallback((id: string) => {
    if (id === "home" || id === "file-transfer") return;

    invoke("close_pty", { id }).catch(console.error);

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

  const handleReorderTabs = useCallback((reorderedTabs: Tab[]) => {
    setTabs(reorderedTabs);
  }, []);

  const handleTitleChange = useCallback((id: string, title: string) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === id ? { ...t, title } : t))
    );
  }, []);

  useEffect(() => {
    const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

    const handleKeyDown = (e: KeyboardEvent) => {
      const isModifier = isMac ? e.metaKey : e.ctrlKey;

      if (
        isModifier &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key.toLowerCase() === "t" || e.code === "KeyT")
      ) {
        e.preventDefault();
        handleNewTab();
        return;
      }

      // Tab switching: Cmd+1..9 on macOS, Ctrl+1..9 on Windows/Linux (1-8 for tabs, 9 for last tab)
      const digitMatch = e.code.match(/^(?:Digit|Numpad)([1-9])$/);
      const digit = digitMatch
        ? parseInt(digitMatch[1], 10)
        : e.key >= "1" && e.key <= "9"
          ? parseInt(e.key, 10)
          : null;

      if (isModifier && !e.altKey && !e.shiftKey && digit !== null) {
        e.preventDefault();
        const allTabIds = ["home", "file-transfer", ...tabs.map((t) => t.id)];
        if (digit === 9) {
          const lastTabId = allTabIds[allTabIds.length - 1];
          if (lastTabId) {
            setActiveTabId(lastTabId);
          }
        } else {
          const targetTabId = allTabIds[digit - 1];
          if (targetTabId) {
            setActiveTabId(targetTabId);
          }
        }
        return;
      }

      if (isModifier && (e.key.toLowerCase() === "w" || e.code === "KeyW")) {
        e.preventDefault();
        if (activeTabId !== "home" && activeTabId !== "file-transfer") {
          closeTabById(activeTabId);
        }
        return;
      }

      // Prevent native webview zooming across the whole window
      if (
        isModifier &&
        !e.altKey &&
        (e.key === "=" ||
          e.key === "+" ||
          e.code === "Equal" ||
          e.code === "NumpadAdd" ||
          e.key === "-" ||
          e.key === "_" ||
          e.code === "Minus" ||
          e.code === "NumpadSubtract" ||
          e.key === "0" ||
          e.code === "Digit0" ||
          e.code === "Numpad0")
      ) {
        e.preventDefault();
      }
    };

    const handleWheel = (e: WheelEvent) => {
      const isZoomWheel = isMac ? (e.metaKey || e.ctrlKey) : e.ctrlKey;
      if (isZoomWheel) {
        // Prevent default webview zoom (TerminalView handles terminal-specific zoom itself)
        e.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("wheel", handleWheel);
    };
  }, [activeTabId, closeTabById, handleNewTab, tabs]);

  return (
    <div className="window-frame">
      <TitleBar
        tabs={tabs}
        activeTabId={activeTabId}
        isFullscreen={isFullscreen}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onRenameTab={handleTitleChange}
        onReorderTabs={handleReorderTabs}
        onNewTab={handleNewTab}
        isTerminalSidebarOpen={isTerminalSidebarOpen}
        onToggleTerminalSidebar={handleToggleTerminalSidebar}
      />

      <main className="main-content bg-background text-foreground relative w-full h-full overflow-hidden">
        {/* Terminal Sessions (Persistent in DOM) */}
        {tabs
          .filter((t) => t.type === "terminal")
          .map((t) => (
            <div
              key={t.id}
              className={`w-full h-full absolute inset-0 ${
                activeTabId === t.id ? "block" : "hidden"
              }`}
            >
              <TerminalView
                tabId={t.id}
                hostId={t.hostId}
                cwd={t.cwd}
                isActive={activeTabId === t.id}
                isSidebarOpen={isTerminalSidebarOpen}
                onCloseSidebar={() => setIsTerminalSidebarOpen(false)}
                onExit={() => closeTabById(t.id)}
                onTitleChange={(title) => handleTitleChange(t.id, title)}
              />
            </div>
          ))}

        {/* Dual-Pane File Manager (Persistent in DOM to maintain SSH connection & active transfers across tab switches) */}
        <div
          className={`w-full h-full absolute inset-0 ${
            activeTabId === "file-transfer" ? "block" : "hidden pointer-events-none"
          }`}
        >
          <FileManagerSplitView
            onNavigateToHosts={() => setActiveTabId("home")}
            pendingHost={pendingSftpHost}
            onPendingHostHandled={() => setPendingSftpHost(null)}
          />
        </div>

        {/* Dynamic Non-Persistent Views (New Tab & Home Dashboard) */}
        {(() => {
          const currentTab = tabs.find((t) => t.id === activeTabId);

          if (currentTab?.type === "terminal" || activeTabId === "file-transfer") {
            return null;
          }

          if (currentTab?.type === "new-tab") {
            return (
              <div className="w-full h-full flex flex-col items-center justify-start pt-24 px-4">
                <NewTabSearch
                  onSelectLocalTerminal={() => {
                    setTabs((prev) =>
                      prev.map((t) =>
                        t.id === activeTabId
                          ? {
                              ...t,
                              title: "Local Terminal",
                              type: "terminal",
                            }
                          : t
                      )
                    );
                  }}
                  onSelectHost={(host) => {
                    setTabs((prev) =>
                      prev.map((t) =>
                        t.id === activeTabId
                          ? {
                              ...t,
                              title: host.label || host.ip,
                              type: "terminal",
                              hostId: host.id,
                            }
                          : t
                      )
                    );
                  }}
                />
              </div>
            );
          }

          if (activeTabId === "home") {
            return (
              <DashboardView
                discovery={discovery}
                onReviewClosed={() => setDiscovery(null)}
                onOpenLocalTerminal={handleOpenLocalTerminal}
                onConnectHost={handleConnectHost}
                onConnectSftpHost={(host) => {
                  setPendingSftpHost(host);
                  setActiveTabId("file-transfer");
                }}
              />
            );
          }

          return null;
        })()}
        {!discovery && !activeVerification && (
          <SshConfigPrompt
            onReview={(host) => {
              setDiscovery(host);
              setActiveTabId("home");
            }}
          />
        )}
      </main>

      {/* Global SSH Host Verification Dialog (TOFU & Mismatch Alert) */}
      <HostVerificationModal
        request={activeVerification}
        onResolved={() => setActiveVerification(null)}
        onStartOver={(req) => {
          // Dispatch window event so the active terminal for this tab re-initiates connection
          window.dispatchEvent(
            new CustomEvent("ssh-restart-session", {
              detail: { tabId: req.tabId },
            })
          );
        }}
      />
    </div>
  );
}

export default App;
