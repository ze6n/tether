import React, { useState, useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TransferProgressPayload, TransferQueueItem, HostOsDetectedPayload, RemoteHostTarget } from "../../types";
import { LeftFileManager } from "./LeftFileManager";
import { RemoteFileManager } from "./RemoteFileManager";
import { TransferPill } from "./TransferPill";
import { TransferQueueModal } from "./TransferQueueModal";
import { getDragSession, clearDragSession, DragItemDescriptor } from "./dragStore";

interface FileManagerSplitViewProps {
  onNavigateToHosts?: () => void;
  pendingHost?: RemoteHostTarget | null;
  onPendingHostHandled?: () => void;
}

const appWindow = getCurrentWindow();

export const FileManagerSplitView: React.FC<FileManagerSplitViewProps> = ({
  onNavigateToHosts,
  pendingHost,
  onPendingHostHandled,
}) => {
  const [connectedHost, setConnectedHost] = useState<RemoteHostTarget | null>(null);
  const [connectingHostId, setConnectingHostId] = useState<string | null>(null);
  const [localPath, setLocalPath] = useState<string>("");
  const [remotePath, setRemotePath] = useState<string>("");
  const [transfers, setTransfers] = useState<TransferQueueItem[]>([]);
  const [isQueueModalOpen, setIsQueueModalOpen] = useState(false);
  const [localRefreshKey, setLocalRefreshKey] = useState(0);
  const [remoteRefreshKey, setRemoteRefreshKey] = useState(0);
  const [isDraggingOverRemote, setIsDraggingOverRemote] = useState(false);
  const [isDraggingOverLocal, setIsDraggingOverLocal] = useState(false);

  // Keep refs for asynchronous drag-and-drop listeners
  const localPathRef = useRef(localPath);
  localPathRef.current = localPath;

  const remotePathRef = useRef(remotePath);
  remotePathRef.current = remotePath;

  const connectedHostRef = useRef(connectedHost);
  connectedHostRef.current = connectedHost;

  const recentTransfersRef = useRef<Map<string, number>>(new Map());

  // Listen for real-time transfer progress events from Rust
  useEffect(() => {
    const unlistenPromise = listen<TransferProgressPayload>(
      "transfer-progress",
      (event) => {
        const payload = event.payload;
        if (payload.status === "completed") {
          if (payload.direction === "upload") {
            setRemoteRefreshKey((k) => k + 1);
          } else if (payload.direction === "download") {
            setLocalRefreshKey((k) => k + 1);
          }
        }
        setTransfers((prev) => {
          const idx = prev.findIndex((i) => i.id === payload.id);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = {
              ...updated[idx],
              transferred_bytes: payload.transferred_bytes,
              total_bytes: payload.total_bytes,
              speed_bps: payload.speed_bps,
              status: payload.status,
              error: payload.error,
            };
            return updated;
          } else {
            // Transfer initiated outside local state
            const filename =
              payload.source_path.split("/").pop() || payload.source_path;
            return [
              ...prev,
              {
                id: payload.id,
                source_path: payload.source_path,
                target_path: payload.target_path,
                filename,
                direction: payload.direction,
                transferred_bytes: payload.transferred_bytes,
                total_bytes: payload.total_bytes,
                speed_bps: payload.speed_bps,
                status: payload.status,
                error: payload.error,
                created_at: Date.now(),
              },
            ];
          }
        });
      }
    );

    const unlistenOsPromise = listen<HostOsDetectedPayload>(
      "host-os-detected",
      (event) => {
        const { hostId, osName } = event.payload;
        if (hostId && osName) {
          setConnectedHost((prev) =>
            prev && prev.id === hostId ? { ...prev, osName } : prev
          );
        }
      }
    );

    return () => {
      unlistenPromise.then((fn) => fn());
      unlistenOsPromise.then((fn) => fn());
    };
  }, []);

  // Connect to Remote Host via SFTP
  const handleConnectHost = useCallback(
    async (host: RemoteHostTarget): Promise<boolean> => {
      setConnectingHostId(host.id);
      try {
        await invoke("sftp_connect", { hostId: host.id });
        setConnectedHost(host);
        return true;
      } catch (err: any) {
        console.error("Failed to connect to SFTP host:", err);
        alert(
          `Connection Failed: ${
            typeof err === "string" ? err : err.message || "Unknown error"
          }`
        );
        return false;
      } finally {
        setConnectingHostId(null);
      }
    },
    []
  );

  // Auto-connect when an SFTP host is requested from dashboard
  useEffect(() => {
    if (pendingHost) {
      if (connectedHostRef.current?.id !== pendingHost.id) {
        handleConnectHost(pendingHost);
      }
      onPendingHostHandled?.();
    }
  }, [pendingHost, handleConnectHost, onPendingHostHandled]);

  // Disconnect active SFTP session
  const handleDisconnectHost = useCallback(async () => {
    if (!connectedHost) return;
    try {
      await invoke("sftp_disconnect", { hostId: connectedHost.id });
    } catch (err) {
      console.error("Failed to disconnect SFTP session:", err);
    } finally {
      setConnectedHost(null);
    }
  }, [connectedHost]);

  // Upload: local file or folder -> remote directory
  const handleUploadFile = useCallback(
    async (sourcePath: string, remoteDir?: string) => {
      const host = connectedHostRef.current;
      if (!host) {
        console.warn("Upload aborted: No remote host connected.");
        return;
      }

      // Target directory defaults to active remote path or root
      const destDir = remoteDir || remotePathRef.current || "/";
      const filename = sourcePath.split("/").pop() || "item";
      const targetPath =
        destDir === "/" ? `/${filename}` : `${destDir}/${filename}`;

      // Prevent duplicate upload triggers within 1.5 seconds
      const transferKey = `${sourcePath}->${targetPath}`;
      const now = Date.now();
      const lastTrigger = recentTransfersRef.current.get(transferKey);
      if (lastTrigger && now - lastTrigger < 1500) {
        return;
      }
      recentTransfersRef.current.set(transferKey, now);

      const transferId = `up-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      const newItem: TransferQueueItem = {
        id: transferId,
        source_path: sourcePath,
        target_path: targetPath,
        filename,
        direction: "upload",
        transferred_bytes: 0,
        total_bytes: 0,
        speed_bps: 0,
        status: "queued",
        created_at: Date.now(),
      };

      setTransfers((prev) => [newItem, ...prev]);
      setIsQueueModalOpen(true);

      try {
        await invoke("start_file_transfer", {
          transferId,
          hostId: host.id,
          direction: "upload",
          sourcePath,
          targetPath,
        });
      } catch (err: any) {
        console.error("Failed to start upload transfer:", err);
        setTransfers((prev) =>
          prev.map((i) =>
            i.id === transferId
              ? {
                  ...i,
                  status: "failed",
                  error: typeof err === "string" ? err : err.message || "Failed",
                }
              : i
          )
        );
      }
    },
    []
  );

  // Download: remote file or folder -> local directory
  const handleDownloadFile = useCallback(
    async (remotePath: string, localDir?: string) => {
      const host = connectedHostRef.current;
      if (!host) return;

      const destDir = localDir || localPathRef.current || "";
      const filename = remotePath.split("/").pop() || "item";
      const targetPath = destDir ? `${destDir}/${filename}` : filename;
      const transferId = `dl-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      const newItem: TransferQueueItem = {
        id: transferId,
        source_path: remotePath,
        target_path: targetPath,
        filename,
        direction: "download",
        transferred_bytes: 0,
        total_bytes: 0,
        speed_bps: 0,
        status: "queued",
        created_at: Date.now(),
      };

      setTransfers((prev) => [newItem, ...prev]);
      setIsQueueModalOpen(true);

      try {
        await invoke("start_file_transfer", {
          transferId,
          hostId: host.id,
          direction: "download",
          sourcePath: remotePath,
          targetPath,
        });
      } catch (err: any) {
        console.error("Failed to start download transfer:", err);
        setTransfers((prev) =>
          prev.map((i) =>
            i.id === transferId
              ? {
                  ...i,
                  status: "failed",
                  error: typeof err === "string" ? err : err.message || "Failed",
                }
              : i
          )
        );
      }
    },
    []
  );

  // Multi-item upload handler
  const handleUploadItems = useCallback(
    async (items: DragItemDescriptor[], remoteDir?: string) => {
      for (const item of items) {
        await handleUploadFile(item.path, remoteDir);
      }
    },
    [handleUploadFile]
  );

  // Multi-item download handler
  const handleDownloadItems = useCallback(
    async (items: DragItemDescriptor[], localDir?: string) => {
      for (const item of items) {
        await handleDownloadFile(item.path, localDir);
      }
    },
    [handleDownloadFile]
  );

  // Cancel an in-flight transfer
  const handleCancelTransfer = useCallback(async (id: string) => {
    try {
      await invoke("cancel_file_transfer", { transferId: id });
    } catch (err) {
      console.error("Failed to cancel transfer:", err);
    }
  }, []);

  // Clear completed and failed transfers from the list
  const handleClearCompleted = useCallback(() => {
    setTransfers((prev) =>
      prev.filter((i) => i.status === "transferring" || i.status === "queued")
    );
  }, []);

  // Listen to native window drag-drop event (handles both external OS drops and in-app WebKit drags intercepted by Tauri)
  useEffect(() => {
    let isCancelled = false;
    let unlistenFn: (() => void) | null = null;

    appWindow.onDragDropEvent((event) => {
      if (isCancelled) return;
      const type = event.payload.type;
      const pos = (event.payload as any).position;
      let x = typeof pos?.x === "number" ? pos.x : window.innerWidth;
      const dpr = window.devicePixelRatio || 1;
      if (dpr > 1 && x > window.innerWidth) {
        x = x / dpr;
      }
      const isRightHalf = x >= window.innerWidth / 2;
      const session = getDragSession();

      if (type === "enter" || type === "over") {
        if (session) {
          setIsDraggingOverRemote(session.sourcePane === "local" && isRightHalf);
          setIsDraggingOverLocal(session.sourcePane === "remote" && !isRightHalf);
        } else {
          setIsDraggingOverRemote(isRightHalf);
          setIsDraggingOverLocal(!isRightHalf);
        }
      } else if (type === "leave") {
        setIsDraggingOverRemote(false);
        setIsDraggingOverLocal(false);
      } else if (type === "drop") {
        setIsDraggingOverRemote(false);
        setIsDraggingOverLocal(false);

        // Case A: In-app drag session (Local <-> Remote)
        if (session && session.items.length > 0) {
          if (session.sourcePane === "local" && isRightHalf) {
            const host = connectedHostRef.current;
            if (host) {
              handleUploadItems(session.items, remotePathRef.current || "/");
            }
          } else if (session.sourcePane === "remote" && !isRightHalf) {
            handleDownloadItems(session.items, localPathRef.current || "");
          }
          clearDragSession();
          return;
        }

        // Case B: Native external file drop from OS desktop / Finder
        const paths = event.payload.paths;
        if (paths && paths.length > 0) {
          const host = connectedHostRef.current;
          if (isRightHalf && host) {
            const targetDir = remotePathRef.current || "/";
            for (const p of paths) {
              handleUploadFile(p, targetDir);
            }
          }
        }
        clearDragSession();
      }
    }).then((unlisten) => {
      if (isCancelled) {
        unlisten();
      } else {
        unlistenFn = unlisten;
      }
    });

    return () => {
      isCancelled = true;
      if (unlistenFn) {
        unlistenFn();
      }
    };
  }, [handleUploadFile, handleUploadItems, handleDownloadItems]);

  return (
    <div className="flex h-full w-full bg-background overflow-hidden relative select-none">
      {/* Left Pane: Local Filesystem */}
      <div className="w-1/2 h-full border-r border-border/60 flex flex-col min-w-0">
        <LeftFileManager
          onCurrentPathChange={setLocalPath}
          refreshKey={localRefreshKey}
          isDropTarget={isDraggingOverLocal}
          onDropFromRemote={(items, localDir) =>
            handleDownloadItems(items, localDir)
          }
        />
      </div>

      {/* Right Pane: Remote SFTP Explorer / Host Selector */}
      <div className="w-1/2 h-full flex flex-col min-w-0 bg-background">
        <RemoteFileManager
          connectedHost={connectedHost}
          onConnectHost={handleConnectHost}
          onDisconnectHost={handleDisconnectHost}
          connectingHostId={connectingHostId}
          onNavigateToHosts={onNavigateToHosts}
          onCurrentPathChange={setRemotePath}
          refreshKey={remoteRefreshKey}
          isDropTarget={isDraggingOverRemote}
          onDropFromLocal={(items, remoteDir) =>
            handleUploadItems(items, remoteDir)
          }
        />
      </div>

      {/* Floating Status Capsule (Bottom Right) */}
      <TransferPill
        items={transfers}
        onClick={() => setIsQueueModalOpen(true)}
      />

      {/* Expandable Transfer Queue Modal */}
      <TransferQueueModal
        isOpen={isQueueModalOpen}
        onClose={() => setIsQueueModalOpen(false)}
        items={transfers}
        onCancelItem={handleCancelTransfer}
        onClearCompleted={handleClearCompleted}
      />
    </div>
  );
};
