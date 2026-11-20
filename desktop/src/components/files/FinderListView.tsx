import React, { useState, useEffect, useMemo, useRef } from "react";
import { FileIcon } from "./FileIcon";
import {
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Search,
  Folder,
  FolderPlus,
  Download,
  Upload,
  Pencil,
  Trash2,
  RotateCw,
  X,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  Button,
  Input,
} from "ui";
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
  onRefresh?: () => void;
  onCreateFolder?: (name: string) => Promise<void>;
  onDeleteItem?: (item: T) => Promise<void>;
  onRenameItem?: (item: T, newName: string) => Promise<void>;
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
  onRefresh,
  onCreateFolder,
  onDeleteItem,
  onRenameItem,
}: FinderListViewProps<T>) {
  const [filterQuery, setFilterQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");

  // Multi-selection state
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(null);

  // Context menu target item (null when right clicking empty space)
  const [contextItem, setContextItem] = useState<T | null>(null);

  // New folder dialog state
  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderError, setNewFolderError] = useState<string | null>(null);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  // Delete confirmation modal state
  const [itemToDelete, setItemToDelete] = useState<T | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Inline rename state
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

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

  // Keyboard shortcut: Cmd/Ctrl + A to select all, Delete/Backspace to delete
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (renamingPath) return;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelectedPaths(new Set(filteredAndSortedItems.map((i) => i.path)));
    } else if (e.key === "Delete" || ((e.metaKey || e.ctrlKey) && e.key === "Backspace")) {
      if (selectedPaths.size > 0) {
        const target = filteredAndSortedItems.find((i) => selectedPaths.has(i.path));
        if (target) {
          e.preventDefault();
          handleDeleteClick(target);
        }
      }
    }
  };

  const handleStartRename = (item: T) => {
    setRenamingPath(item.path);
    setRenamingName(item.name);
  };

  const handleCommitRename = async () => {
    if (!renamingPath) return;
    const targetItem = items.find((i) => i.path === renamingPath);
    const trimmed = renamingName.trim();
    setRenamingPath(null);

    if (targetItem && trimmed && trimmed !== targetItem.name && onRenameItem) {
      try {
        await onRenameItem(targetItem, trimmed);
      } catch (err: any) {
        console.error("Rename failed:", err);
      }
    }
  };

  const handleCancelRename = () => {
    setRenamingPath(null);
  };

  useEffect(() => {
    if (renamingPath && renameInputRef.current) {
      renameInputRef.current.focus();
      const dotIdx = renamingName.lastIndexOf(".");
      const currentItem = items.find((i) => i.path === renamingPath);
      if (dotIdx > 0 && currentItem && !currentItem.is_dir) {
        renameInputRef.current.setSelectionRange(0, dotIdx);
      } else {
        renameInputRef.current.select();
      }
    }
  }, [renamingPath]);

  const handleOpenNewFolder = () => {
    setNewFolderName("untitled folder");
    setNewFolderError(null);
    setIsNewFolderOpen(true);
  };

  const handleConfirmNewFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setNewFolderError("Folder name cannot be empty");
      return;
    }
    if (trimmed.includes("/") || trimmed.includes("\\")) {
      setNewFolderError("Folder name cannot contain slashes");
      return;
    }
    setIsCreatingFolder(true);
    try {
      if (onCreateFolder) {
        await onCreateFolder(trimmed);
      }
      setIsNewFolderOpen(false);
    } catch (err: any) {
      setNewFolderError(
        typeof err === "string" ? err : err.message || "Failed to create folder"
      );
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handleDeleteClick = (item: T) => {
    setItemToDelete(item);
  };

  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    setIsDeleting(true);
    try {
      if (onDeleteItem) {
        await onDeleteItem(itemToDelete);
      }
      setItemToDelete(null);
    } catch (err: any) {
      console.error("Delete failed:", err);
    } finally {
      setIsDeleting(false);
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

      {/* Rows Container with Context Menu */}
      <ContextMenu>
        <ContextMenuTrigger
          className="flex-1 overflow-y-auto min-h-0 focus:outline-none flex flex-col"
          onContextMenu={(e) => {
            const targetEl = e.target as HTMLElement;
            if (!targetEl.closest("[data-file-row]")) {
              setContextItem(null);
            }
          }}
        >
          {loading ? (
            <div className="flex flex-col items-center justify-center h-48 gap-3 text-muted-foreground my-auto">
              <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              <span className="text-xs">Reading items...</span>
            </div>
          ) : filteredAndSortedItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-muted-foreground gap-1.5 my-auto">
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
                const isRenaming = renamingPath === item.path;

                return (
                  <div
                    key={item.path}
                    data-file-row="true"
                    draggable={!isRenaming}
                    style={{ WebkitUserDrag: "element" } as React.CSSProperties}
                    onDragStart={(e) => {
                      if (isRenaming) {
                        e.preventDefault();
                        return;
                      }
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
                    onContextMenu={() => {
                      setContextItem(item);
                      if (!selectedPaths.has(item.path)) {
                        setSelectedPaths(new Set([item.path]));
                        setLastSelectedIndex(index);
                      }
                    }}
                    onClick={(e) => {
                      if (isRenaming) return;
                      handleItemClick(item, index, e);
                    }}
                    onDoubleClick={() => {
                      if (isRenaming) return;
                      onOpenItem(item);
                    }}
                    className={`grid grid-cols-[minmax(130px,1fr)_130px_70px_85px] items-center px-3 h-10 text-xs cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-accent/40 text-accent-foreground font-medium border-y border-border/40 shadow-xs"
                        : "hover:bg-muted/20 text-foreground/85 hover:text-foreground"
                    }`}
                  >
                    {/* Name + Native OS Icon / Inline Rename Input */}
                    <div className="flex items-center gap-2.5 min-w-0 pr-2">
                      <FileIcon
                        iconBase64={iconBase64}
                        isDir={item.is_dir}
                        className="w-5 h-5 flex-shrink-0"
                      />
                      {isRenaming ? (
                        <input
                          ref={renameInputRef}
                          type="text"
                          value={renamingName}
                          onChange={(e) => setRenamingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCommitRename();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              handleCancelRename();
                            }
                          }}
                          onBlur={handleCommitRename}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className="h-6 w-full px-1.5 py-0 text-xs bg-card border border-ring rounded text-foreground outline-none ring-1 ring-ring font-normal"
                        />
                      ) : (
                        <span
                          className={`truncate ${item.is_hidden ? "opacity-50 italic" : ""}`}
                          title={item.name}
                        >
                          {item.name}
                        </span>
                      )}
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
        </ContextMenuTrigger>

        <ContextMenuContent>
          <ContextMenuItem onClick={handleOpenNewFolder}>
            <FolderPlus className="w-3.5 h-3.5" />
            <span>New Folder</span>
          </ContextMenuItem>
          {contextItem && (
            <>
              <ContextMenuItem onClick={() => handleStartRename(contextItem)}>
                <Pencil className="w-3.5 h-3.5" />
                <span>Rename</span>
              </ContextMenuItem>
              <ContextMenuItem
                variant="destructive"
                onClick={() => handleDeleteClick(contextItem)}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </ContextMenuItem>
            </>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => onRefresh?.()}>
            <RotateCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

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

      {/* New Folder Modal */}
      {isNewFolderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs select-none animate-in fade-in duration-150">
          <div className="relative w-full max-w-sm bg-card border border-border rounded-xl shadow-2xl overflow-hidden flex flex-col p-4 gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <FolderPlus className="w-4 h-4 text-primary" />
                <span>New Folder</span>
              </div>
              <button
                type="button"
                onClick={() => setIsNewFolderOpen(false)}
                className="p-1 text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded-md transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Name</label>
              <Input
                type="text"
                value={newFolderName}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  if (newFolderError) setNewFolderError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleConfirmNewFolder();
                  } else if (e.key === "Escape") {
                    setIsNewFolderOpen(false);
                  }
                }}
                placeholder="Folder name"
                autoFocus
                className="h-8 text-xs"
              />
              {newFolderError && (
                <span className="text-[11px] text-destructive">{newFolderError}</span>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsNewFolderOpen(false)}
                disabled={isCreatingFolder}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={handleConfirmNewFolder}
                disabled={isCreatingFolder || !newFolderName.trim()}
              >
                {isCreatingFolder ? "Creating..." : "Create"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {itemToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs select-none animate-in fade-in duration-150">
          <div className="relative w-full max-w-sm bg-card border border-border rounded-xl shadow-2xl overflow-hidden flex flex-col p-4 gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
                <Trash2 className="w-4 h-4" />
                <span>Delete {itemToDelete.is_dir ? "Folder" : "File"}</span>
              </div>
              <button
                type="button"
                onClick={() => setItemToDelete(null)}
                className="p-1 text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded-md transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed">
              Are you sure you want to delete <span className="font-semibold text-foreground">"{itemToDelete.name}"</span>?
              {itemToDelete.is_dir && " All contents inside this folder will be permanently deleted."}
              {" "}This action cannot be undone.
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setItemToDelete(null)}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
              >
                {isDeleting ? "Deleting..." : "Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
