import React, { useState } from "react";
import {
  X,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Trash2,
  Clock,
} from "lucide-react";
import { TransferQueueItem } from "../../types";

interface TransferQueueModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: TransferQueueItem[];
  onCancelItem: (id: string) => void;
  onClearCompleted: () => void;
}

export const TransferQueueModal: React.FC<TransferQueueModalProps> = ({
  isOpen,
  onClose,
  items,
  onCancelItem,
  onClearCompleted,
}) => {
  const [filterTab, setFilterTab] = useState<"all" | "active" | "completed">("all");

  if (!isOpen) return null;

  const activeCount = items.filter(
    (i) => i.status === "transferring" || i.status === "queued"
  ).length;
  const completedCount = items.filter((i) => i.status === "completed").length;
  const failedCount = items.filter((i) => i.status === "failed").length;

  const filteredItems = items.filter((item) => {
    if (filterTab === "active") {
      return item.status === "transferring" || item.status === "queued";
    }
    if (filterTab === "completed") {
      return item.status === "completed" || item.status === "failed";
    }
    return true;
  });

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const formatSpeed = (bytesPerSec: number) => {
    if (bytesPerSec < 1024) return `${bytesPerSec} B/s`;
    if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  };

  const calculateEta = (item: TransferQueueItem) => {
    if (item.status !== "transferring" || item.speed_bps <= 0) return null;
    const remaining = item.total_bytes - item.transferred_bytes;
    if (remaining <= 0) return null;
    const seconds = Math.ceil(remaining / item.speed_bps);
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs select-none animate-in fade-in duration-150">
      <div className="relative w-full max-w-2xl bg-card border border-border rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border/70 bg-card/60">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-foreground">
              File Transfers
            </span>
            <div className="flex items-center gap-1.5 text-xs">
              {activeCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-primary/20 text-primary border border-primary/30">
                  {activeCount} Active
                </span>
              )}
              {completedCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                  {completedCount} Done
                </span>
              )}
              {failedCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-destructive/15 text-destructive border border-destructive/20">
                  {failedCount} Failed
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {completedCount > 0 && (
              <button
                type="button"
                onClick={onClearCompleted}
                className="flex items-center gap-1 px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Finished</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tab Filters */}
        <div className="flex items-center gap-1 px-4 py-2 border-b border-border/40 bg-muted/15 text-xs">
          <button
            type="button"
            onClick={() => setFilterTab("all")}
            className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              filterTab === "all"
                ? "bg-accent/40 text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            All ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab("active")}
            className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              filterTab === "active"
                ? "bg-accent/40 text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Active ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab("completed")}
            className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              filterTab === "completed"
                ? "bg-accent/40 text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Completed ({completedCount + failedCount})
          </button>
        </div>

        {/* Transfer Item List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-[220px]">
          {filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-44 text-muted-foreground gap-2">
              <Clock className="w-8 h-8 opacity-30" />
              <span className="text-xs">No transfers in this view</span>
            </div>
          ) : (
            filteredItems.map((item) => {
              const isUpload = item.direction === "upload";
              const percent =
                item.total_bytes > 0
                  ? Math.min(
                      100,
                      Math.round((item.transferred_bytes / item.total_bytes) * 100)
                    )
                  : item.status === "completed"
                  ? 100
                  : 0;

              const eta = calculateEta(item);

              return (
                <div
                  key={item.id}
                  className="p-3 bg-muted/20 hover:bg-muted/30 border border-border/50 rounded-lg space-y-2 transition-colors"
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase ${
                          isUpload
                            ? "bg-primary/20 text-primary border border-primary/30"
                            : "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                        }`}
                      >
                        {isUpload ? (
                          <>
                            <ArrowUp className="w-2.5 h-2.5" /> Upload
                          </>
                        ) : (
                          <>
                            <ArrowDown className="w-2.5 h-2.5" /> Download
                          </>
                        )}
                      </span>
                      <span className="font-semibold text-foreground truncate max-w-[280px]">
                        {item.filename}
                      </span>
                      <span className="text-muted-foreground text-[11px] truncate max-w-[180px]">
                        → {item.target_path}
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      {item.status === "completed" ? (
                        <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Done
                        </span>
                      ) : item.status === "failed" ? (
                        <span
                          title={item.error}
                          className="flex items-center gap-1 text-[11px] font-medium text-destructive"
                        >
                          <AlertCircle className="w-3.5 h-3.5" />
                          Failed
                        </span>
                      ) : item.status === "cancelled" ? (
                        <span className="text-[11px] text-muted-foreground">
                          Cancelled
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onCancelItem(item.id)}
                          title="Cancel transfer"
                          className="p-1 text-muted-foreground hover:text-destructive rounded transition-colors cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="w-full h-1.5 bg-muted/60 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        item.status === "completed"
                          ? "bg-emerald-500"
                          : item.status === "failed"
                          ? "bg-destructive"
                          : "bg-primary"
                      }`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>

                  {/* Meta stats footer */}
                  <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground">
                    <span>
                      {formatBytes(item.transferred_bytes)} /{" "}
                      {formatBytes(item.total_bytes)} ({percent}%)
                    </span>
                    {item.status === "transferring" && (
                      <div className="flex items-center gap-2">
                        <span>{formatSpeed(item.speed_bps)}</span>
                        {eta && <span>• ETA: {eta}</span>}
                      </div>
                    )}
                    {item.status === "failed" && item.error && (
                      <span className="text-destructive truncate max-w-[300px]">
                        {item.error}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
