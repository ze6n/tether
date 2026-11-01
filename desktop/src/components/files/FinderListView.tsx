import React, { useState, useEffect, useMemo, useRef } from "react";
import { FileIcon } from "./FileIcon";
import { ArrowUp, ArrowDown, ArrowUpDown, Search, Folder, Download, Upload } from "lucide-react";
import { setDragSession, DragItemDescriptor } from "./dragStore";

export interface BaseFileItem {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink?: boolean;
  is_hidden?: boolean;
  size: number;
  modified_timestamp?: number;
  extension?: string;
  kind: string;
  permissions_str?: string;
}

interface FinderListViewProps<T extends BaseFileItem = BaseFileItem> {
  items: T[];
  icons?: Record<string, string>;
  loading: boolean;
  onOpenItem: (item: T) => void;
  paneType?: "local" | "remote";
  onDragStartItems?: (items: T[], e: React.DragEvent) => void;
  onDropOnPane?: (e: React.DragEvent) => void;
  isDropTarget?: boolean;
}

type SortField = "name" | "modified" | "size" | "kind";
type SortOrder = "asc" | "desc";

export function FinderListView<T extends BaseFileItem = BaseFileItem>({
  items,
  icons,
  loading,
  onOpenItem,
  paneType = "local",
  onDragStartItems,
  onDropOnPane,
  isDropTarget: externalIsDropTarget = false,
}: FinderListViewProps<T>) {
  const [filterQuery, setFilterQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");

  // Multi-selection state
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(null);

  // Depth-counter drop target state
  const dragCounter = useRef(0);
  const [internalDropTarget, setInternalDropTarget] = useState(false);

  // Persistent flyweight icon registry across directory navigation
  const [iconRegistry, setIconRegistry] = useState<Record<string, string>>({});

  useEffect(() => {
    if (icons && Object.keys(icons).length > 0) {
      setIconRegistry((prev) => ({ ...prev, ...icons }));
    }
  }, [icons]);

  // Reset selection when items change (e.g. navigated to a different folder)
  useEffect(() => {
    setSelectedPaths(new Set());
    setLastSelectedIndex(null);
  }, [items]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  };

  const filteredAndSortedItems = useMemo(() => {
    let result = items;

    if (filterQuery.trim()) {
      const q = filterQuery.toLowerCase();
      result = result.filter((item) => item.name.toLowerCase().includes(q));
    }

    return [...result].sort((a, b) => {
      // Folders always sorted on top (Finder behavior)
      if (a.is_dir && !b.is_dir) return -1;
      if (!a.is_dir && b.is_dir) return 1;

      let cmp = 0;
      switch (sortField) {
        case "name":
          cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
          break;
        case "modified":
          cmp = (a.modified_timestamp || 0) - (b.modified_timestamp || 0);
          break;
        case "size":
          cmp = a.size - b.size;
          break;
        case "kind":
          cmp = a.kind.localeCompare(b.kind);
          break;
      }

      return sortOrder === "asc" ? cmp : -cmp;
    });
  }, [items, filterQuery, sortField, sortOrder]);

  const handleItemClick = (item: T, index: number, e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey) {
      // Toggle individual selection
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(item.path)) {
          next.delete(item.path);
        } else {
          next.add(item.path);
        }
        return next;
      });
      setLastSelectedIndex(index);
    } else if (e.shiftKey && lastSelectedIndex !== null) {
      // Contiguous range selection
      const start = Math.min(lastSelectedIndex, index);
      const end = Math.max(lastSelectedIndex, index);
      const next = new Set(selectedPaths);
      for (let i = start; i <= end; i++) {
        next.add(filteredAndSortedItems[i].path);
      }
      setSelectedPaths(next);
    } else {
      // Single selection
      setSelectedPaths(new Set([item.path]));
      setLastSelectedIndex(index);
    }
  };

  // Keyboard shortcut: Cmd/Ctrl + A to select all
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelectedPaths(new Set(filteredAndSortedItems.map((i) => i.path)));
    }
  };

  // Drag-and-drop depth counter handlers to prevent row bubbling cancellation
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current += 1;
    setInternalDropTarget(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current -= 1;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setInternalDropTarget(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!internalDropTarget) {
      setInternalDropTarget(true);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setInternalDropTarget(false);
    onDropOnPane?.(e);
  };

  const formatSize = (bytes: number, isDir: boolean) => {
    if (isDir) return "--";
    if (bytes === 0) return "Zero KB";
    const k = 1024;
    const sizes = ["bytes", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    if (i === 0) return `${bytes} bytes`;
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const formatDate = (timestamp?: number) => {
    if (!timestamp) return "--";
    const date = new Date(timestamp * 1000);
    const now = new Date();

    const isToday =
      date.getDate() === now.getDate() &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear();

    const timeStr = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    if (isToday) {
      return `Today at ${timeStr}`;
    }

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      date.getDate() === yesterday.getDate() &&
      date.getMonth() === yesterday.getMonth() &&
      date.getFullYear() === yesterday.getFullYear();

    if (isYesterday) {
      return `Yesterday at ${timeStr}`;
    }

    return (
      date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
      }) + `, ${timeStr}`
    );
  };

  const isHighlightedAsDrop = internalDropTarget || externalIsDropTarget;

  return (
    <div
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`flex-1 flex flex-col min-h-0 bg-background text-foreground select-none overflow-hidden relative transition-colors focus:outline-none ${
        isHighlightedAsDrop ? "ring-2 ring-primary ring-inset bg-primary/[0.04]" : ""
      }`}
    >
      {/* Search Filter Header */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/50 bg-card/20 flex-shrink-0">
        <div className="relative w-56">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Search items..."
            className="w-full pl-8 pr-2.5 py-1 text-xs bg-muted/30 border border-border/60 rounded-md text-foreground placeholder:text-muted-foreground outline-none focus:border-ring focus:ring-1 focus:ring-ring/40 transition-colors"
          />
        </div>
        <div className="flex items-center gap-2">
          {selectedPaths.size > 1 && (
            <span className="text-[11px] font-medium text-primary bg-primary/10 px-2 py-0.5 rounded">
              {selectedPaths.size} selected
            </span>
          )}
          <span className="text-[11px] text-muted-foreground font-mono">
            {filteredAndSortedItems.length} item{filteredAndSortedItems.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      {/* Finder Columns Header */}
      <div className="grid grid-cols-[minmax(130px,1fr)_130px_70px_85px] px-3 py-2 text-[11px] font-semibold tracking-wide text-muted-foreground border-b border-border/50 bg-muted/15 flex-shrink-0">
        <button
          type="button"
          onClick={() => handleSort("name")}
          className="flex items-center gap-1.5 hover:text-foreground text-left transition-colors truncate cursor-pointer"
        >
          <span>Name</span>
          {sortField === "name" ? (
            sortOrder === "asc" ? <ArrowUp className="w-3.5 h-3.5 text-primary" /> : <ArrowDown className="w-3.5 h-3.5 text-primary" />
          ) : (
            <ArrowUpDown className="w-3.5 h-3.5 opacity-30" />
          )}
        </button>

        <button
          type="button"
          onClick={() => handleSort("modified")}
          className="flex items-center gap-1.5 hover:text-foreground text-left transition-colors truncate cursor-pointer"
        >
          <span>Date Modified</span>
          {sortField === "modified" ? (
            sortOrder === "asc" ? <ArrowUp className="w-3.5 h-3.5 text-primary" /> : <ArrowDown className="w-3.5 h-3.5 text-primary" />
          ) : (
            <ArrowUpDown className="w-3.5 h-3.5 opacity-30" />
          )}
        </button>

        <button
          type="button"
          onClick={() => handleSort("size")}
          className="flex items-center justify-end gap-1.5 hover:text-foreground text-right transition-colors cursor-pointer"
        >
          <span>Size</span>
          {sortField === "size" ? (
            sortOrder === "asc" ? <ArrowUp className="w-3.5 h-3.5 text-primary" /> : <ArrowDown className="w-3.5 h-3.5 text-primary" />
          ) : (
            <ArrowUpDown className="w-3.5 h-3.5 opacity-30" />
          )}
        </button>

        <button
          type="button"
          onClick={() => handleSort("kind")}
          className="flex items-center justify-end gap-1.5 hover:text-foreground text-right transition-colors cursor-pointer"
        >
          <span>{paneType === "remote" ? "Permissions" : "Kind"}</span>
          {sortField === "kind" ? (
            sortOrder === "asc" ? <ArrowUp className="w-3.5 h-3.5 text-primary" /> : <ArrowDown className="w-3.5 h-3.5 text-primary" />
          ) : (
            <ArrowUpDown className="w-3.5 h-3.5 opacity-30" />
          )}
        </button>
      </div>

      {/* Rows Container */}
      <div className="flex-1 overflow-y-auto min-h-0 focus:outline-none">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-48 gap-3 text-muted-foreground">
            <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <span className="text-xs">Reading items...</span>
          </div>
        ) : filteredAndSortedItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-muted-foreground gap-1.5">
            <Folder className="w-8 h-8 opacity-40" />
            <span className="text-xs">
              {filterQuery ? "No matching items found" : "Folder is empty"}
            </span>
          </div>
        ) : (
          <div className="divide-y divide-border/25">
            {filteredAndSortedItems.map((item, index) => {
              const isSelected = selectedPaths.has(item.path);
              const isApp = item.extension === "app";
              const iconKey = isApp
                ? item.path
                : item.is_dir
                ? "folder"
                : (item.extension?.toLowerCase() || "default");
              const iconBase64 = iconRegistry[iconKey];

              return (
                <div
                  key={item.path}
                  draggable={true}
                  style={{ WebkitUserDrag: "element" } as React.CSSProperties}
                  onDragStart={(e) => {
                    let itemsToDrag: T[] = [];
                    if (selectedPaths.has(item.path) && selectedPaths.size > 1) {
                      itemsToDrag = filteredAndSortedItems.filter((i) =>
                        selectedPaths.has(i.path)
                      );
                    } else {
                      setSelectedPaths(new Set([item.path]));
                      itemsToDrag = [item];
                    }

                    const dragPayload: DragItemDescriptor[] = itemsToDrag.map((i) => ({
                      path: i.path,
                      name: i.name,
                      is_dir: i.is_dir,
                      size: i.size,
                    }));

                    // In-memory store: completely immune to WebKit pasteboard stripping
                    setDragSession({
                      sourcePane: paneType,
                      items: dragPayload,
                    });

                    // Set standard text/plain fallback
                    e.dataTransfer.setData("text/plain", JSON.stringify(dragPayload));
                    e.dataTransfer.effectAllowed = "copyMove";
                    onDragStartItems?.(itemsToDrag, e);
                  }}
                  onClick={(e) => handleItemClick(item, index, e)}
                  onDoubleClick={() => onOpenItem(item)}
                  className={`grid grid-cols-[minmax(130px,1fr)_130px_70px_85px] items-center px-3 h-10 text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-accent/40 text-accent-foreground font-medium border-y border-border/40 shadow-xs"
                      : "hover:bg-muted/20 text-foreground/85 hover:text-foreground"
                  }`}
                >
                  {/* Name + Native OS Icon */}
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    <FileIcon
                      iconBase64={iconBase64}
                      isDir={item.is_dir}
                      className="w-5 h-5 flex-shrink-0"
                    />
                    <span
                      className={`truncate ${item.is_hidden ? "opacity-50 italic" : ""}`}
                      title={item.name}
                    >
                      {item.name}
                    </span>
                  </div>

                  {/* Date Modified */}
                  <span className="text-muted-foreground truncate text-[12px]">
                    {formatDate(item.modified_timestamp)}
                  </span>

                  {/* Size */}
                  <span className="text-right text-muted-foreground font-mono text-[11px] truncate">
                    {formatSize(item.size, item.is_dir)}
                  </span>

                  {/* Kind or Permissions */}
                  <span
                    className={`text-right text-muted-foreground truncate text-[12px] ${
                      item.permissions_str ? "font-mono text-[11px]" : ""
                    }`}
                  >
                    {item.permissions_str || item.kind}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Visual Drop Overlay Cue */}
      {isHighlightedAsDrop && (
        <div className="absolute inset-2 pointer-events-none rounded-lg border-2 border-dashed border-primary bg-primary/10 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 z-20">
          {paneType === "remote" ? (
            <Upload className="w-8 h-8 text-primary animate-bounce" />
          ) : (
            <Download className="w-8 h-8 text-primary animate-bounce" />
          )}
          <span className="text-xs font-semibold text-primary">
            {paneType === "remote"
              ? "Drop files or folders to Upload to remote host"
              : "Drop files or folders to Download to local folder"}
          </span>
        </div>
      )}
    </div>
  );
}
