import React from "react";
import { ArrowUp, ArrowDown, CheckCircle2, AlertCircle } from "lucide-react";
import { TransferQueueItem } from "../../types";

interface TransferPillProps {
  items: TransferQueueItem[];
  onClick: () => void;
}

export const TransferPill: React.FC<TransferPillProps> = ({ items, onClick }) => {
  const activeItems = items.filter(
    (i) => i.status === "transferring" || i.status === "queued"
  );
  const completedItems = items.filter((i) => i.status === "completed");
  const failedItems = items.filter((i) => i.status === "failed");

  if (items.length === 0) {
    return null;
  }

  // Calculate aggregate metrics for active transfers
  const totalActiveBytes = activeItems.reduce((acc, i) => acc + i.total_bytes, 0);
  const transferredActiveBytes = activeItems.reduce(
    (acc, i) => acc + i.transferred_bytes,
    0
  );
  const totalSpeed = activeItems.reduce((acc, i) => acc + i.speed_bps, 0);

  const percent =
    totalActiveBytes > 0
      ? Math.min(100, Math.round((transferredActiveBytes / totalActiveBytes) * 100))
      : 0;

  const formatSpeed = (bytesPerSec: number) => {
    if (bytesPerSec < 1024) return `${bytesPerSec} B/s`;
    if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  };

  const hasUploads = activeItems.some((i) => i.direction === "upload");
  const hasDownloads = activeItems.some((i) => i.direction === "download");

  return (
    <div
      onClick={onClick}
      role="button"
      tabIndex={0}
      title="Click to view transfer queue"
      className="absolute bottom-3 right-4 z-30 flex items-center gap-2.5 px-3 py-2 rounded-full bg-card/95 hover:bg-card border border-border/80 shadow-lg hover:shadow-xl backdrop-blur-md transition-all duration-200 cursor-pointer select-none group hover:scale-[1.02]"
    >
      {/* Icon Indicator */}
      <div className="flex items-center gap-0.5 text-primary">
        {activeItems.length > 0 ? (
          <>
            {hasUploads && <ArrowUp className="w-3.5 h-3.5 animate-pulse" />}
            {hasDownloads && <ArrowDown className="w-3.5 h-3.5 animate-pulse" />}
          </>
        ) : failedItems.length > 0 ? (
          <AlertCircle className="w-3.5 h-3.5 text-destructive" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
        )}
      </div>

      {/* Main Text & Progress */}
      {activeItems.length > 0 ? (
        <div className="flex items-center gap-2.5 text-xs">
          <span className="font-semibold text-foreground">
            {activeItems.length} active
          </span>
          {/* Mini progress track */}
          <div className="w-14 h-1.5 bg-muted/60 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-300 ease-out"
              style={{ width: `${percent}%` }}
            />
          </div>
          <span className="text-[11px] text-muted-foreground font-mono">
            {percent}% • {formatSpeed(totalSpeed)}
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-xs">
          <span className="font-medium text-foreground">
            {completedItems.length} completed
          </span>
          {failedItems.length > 0 && (
            <span className="text-destructive font-medium">
              ({failedItems.length} failed)
            </span>
          )}
        </div>
      )}
    </div>
  );
};
