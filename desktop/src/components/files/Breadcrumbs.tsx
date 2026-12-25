import React from "react";
import { ChevronLeft, ArrowUp, RotateCw, Eye, EyeOff, Home } from "lucide-react";

interface BreadcrumbsProps {
  currentPath: string;
  homePath: string;
  canGoBack: boolean;
  showHidden: boolean;
  onNavigate: (path: string) => void;
  onGoBack: () => void;
  onGoUp: () => void;
  onRefresh: () => void;
  onToggleHidden: () => void;
}

export const Breadcrumbs: React.FC<BreadcrumbsProps> = ({
  currentPath,
  homePath,
  canGoBack,
  showHidden,
  onNavigate,
  onGoBack,
  onGoUp,
  onRefresh,
  onToggleHidden,
}) => {
  // Compute breadcrumb segments relative to home if inside home
  const isInsideHome = currentPath === homePath || currentPath.startsWith(homePath + "/");

  const buildSegments = () => {
    if (isInsideHome) {
      const rel = currentPath === homePath ? "" : currentPath.slice(homePath.length + 1);
      const parts = rel.split("/").filter(Boolean);
      const segs: { label: string; path: string }[] = [{ label: "~", path: homePath }];
      let acc = homePath;
      for (const part of parts) {
        acc = `${acc}/${part}`;
        segs.push({ label: part, path: acc });
      }
      return segs;
    }

    const parts = currentPath.split("/").filter(Boolean);
    const segs: { label: string; path: string }[] = [{ label: "/", path: "/" }];
    let acc = "";
    for (const part of parts) {
      acc = `${acc}/${part}`;
      segs.push({ label: part, path: acc });
    }
    return segs;
  };

  const segments = buildSegments();

  return (
    <div className="flex items-center gap-2 px-3 py-2 bg-sidebar/50 border-b border-border/60 select-none text-xs">
      {/* History & Nav Controls */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={!canGoBack}
          onClick={onGoBack}
          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50 disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
          title="Back"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onGoUp}
          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer"
          title="Enclosing Folder"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onNavigate(homePath)}
          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer"
          title="Home (~)"
        >
          <Home className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRefresh}
          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer"
          title="Refresh"
        >
          <RotateCw className="w-4 h-4" />
        </button>
      </div>

      {/* Path Display */}
      <div className="flex-1 flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 px-2.5 bg-card/40 border border-border/60 rounded-lg font-mono text-[12px]">
        {segments.map((seg, idx) => (
          <React.Fragment key={seg.path}>
            {idx > 0 && <span className="text-muted-foreground/40 select-none">/</span>}
            <button
              type="button"
              onClick={() => onNavigate(seg.path)}
              className={`px-1 py-0.5 rounded transition-colors whitespace-nowrap cursor-pointer ${
                idx === segments.length - 1
                  ? "text-foreground font-semibold"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
              }`}
            >
              {seg.label}
            </button>
          </React.Fragment>
        ))}
      </div>

      {/* Hidden Files Toggle */}
      <button
        type="button"
        onClick={onToggleHidden}
        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
          showHidden
            ? "bg-accent text-accent-foreground shadow-xs"
            : "hover:bg-muted/50 text-muted-foreground hover:text-foreground"
        }`}
        title={showHidden ? "Hide Hidden Files (⌘.)" : "Show Hidden Files (⌘.)"}
      >
        {showHidden ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
      </button>
    </div>
  );
};
