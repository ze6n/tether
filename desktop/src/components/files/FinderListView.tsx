import React, { useState, useEffect, useMemo } from "react";
import { LocalFileItem } from "../../types";
import { FileIcon } from "./FileIcon";
import { ArrowUp, ArrowDown, ArrowUpDown, Search, Folder } from "lucide-react";

interface FinderListViewProps {
  items: LocalFileItem[];
  icons?: Record<string, string>;
  loading: boolean;
  onOpenItem: (item: LocalFileItem) => void;
}

type SortField = "name" | "modified" | "size" | "kind";
type SortOrder = "asc" | "desc";

export const FinderListView: React.FC<FinderListViewProps> = ({
  items,
  icons,
  loading,
  onOpenItem,
}) => {
  const [filterQuery, setFilterQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  // Persistent flyweight icon registry across directory navigation
  const [iconRegistry, setIconRegistry] = useState<Record<string, string>>({});

  useEffect(() => {
    if (icons && Object.keys(icons).length > 0) {
      setIconRegistry((prev) => ({ ...prev, ...icons }));
    }
  }, [icons]);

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

    return date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
    }) + `, ${timeStr}`;
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-background text-foreground select-none overflow-hidden">
      {/* Search Filter Header */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/50 bg-card/20">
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
        <span className="text-[11px] text-muted-foreground font-mono">
          {filteredAndSortedItems.length} item{filteredAndSortedItems.length === 1 ? "" : "s"}
        </span>
      </div>

      {/* Finder Columns Header */}
      <div className="grid grid-cols-[minmax(130px,1fr)_130px_70px_85px] px-3 py-2 text-[11px] font-semibold tracking-wide text-muted-foreground border-b border-border/50 bg-muted/15">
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
          <span>Kind</span>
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
            {filteredAndSortedItems.map((item) => {
              const isSelected = selectedPath === item.path;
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
                  onClick={() => setSelectedPath(item.path)}
                  onDoubleClick={() => onOpenItem(item)}
                  // Comfortable row height (~40px)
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

                  {/* Kind */}
                  <span className="text-right text-muted-foreground truncate text-[12px]">
                    {item.kind}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
