import { useState, useEffect, useMemo } from "react";
import {
  Button,
  Input,
} from "ui";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  FingerPrintIcon,
  Search01Icon,
  Delete02Icon,
} from "@hugeicons/core-free-icons";
import { invoke } from "@tauri-apps/api/core";
import type { StoredKnownHost, StoredHost } from "../../types";

interface KnownHostsViewProps {
  onConnectHost?: (host: StoredHost) => void;
}

export function KnownHostsView({ onConnectHost: _ }: KnownHostsViewProps) {
  const [knownHosts, setKnownHosts] = useState<StoredKnownHost[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [hostToDelete, setHostToDelete] = useState<StoredKnownHost | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadKnownHosts = async () => {
    try {
      const data = await invoke<StoredKnownHost[]>("get_known_hosts");
      setKnownHosts(data);
    } catch (err) {
      console.error("Failed to load known hosts:", err);
    }
  };

  useEffect(() => {
    loadKnownHosts();
  }, []);

  const confirmDelete = async () => {
    if (!hostToDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await invoke("delete_known_host", { id: hostToDelete.id });
      setKnownHosts((prev) => prev.filter((h) => h.id !== hostToDelete.id));
      setHostToDelete(null);
    } catch (err) {
      console.error("Failed to delete known host:", err);
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredHosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return knownHosts;
    return knownHosts.filter(
      (h) =>
        h.hostname.toLowerCase().includes(q) ||
        h.keyType.toLowerCase().includes(q) ||
        h.fingerprint.toLowerCase().includes(q) ||
        h.port.toString().includes(q)
    );
  }, [knownHosts, searchQuery]);

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 overflow-hidden">
      {/* Header with Title and Search */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border/60 gap-4">
        <h2 className="text-lg font-semibold tracking-tight text-foreground font-heading">
          Known Hosts
        </h2>

        {/* Search Input */}
        <div className="relative w-64 max-w-full">
          <HugeiconsIcon
            icon={Search01Icon}
            strokeWidth={2}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none"
          />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search host, fingerprint..."
            className="pl-8 h-8 text-xs bg-muted/20 border-border/60"
          />
        </div>
      </div>

      {/* Main Content */}
      {knownHosts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center select-none">
          <div className="flex size-12 items-center justify-center rounded-full bg-muted/50 text-muted-foreground mb-3">
            <HugeiconsIcon icon={FingerPrintIcon} strokeWidth={1.5} className="size-6" />
          </div>
          <h3 className="text-sm font-medium text-foreground font-heading">
            No known hosts
          </h3>
        </div>
      ) : filteredHosts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center select-none">
          <p className="text-xs text-muted-foreground">
            No known hosts match <span className="font-semibold text-foreground">"{searchQuery}"</span>
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6 select-none">
          <div className="grid grid-cols-[repeat(auto-fill,280px)] gap-3">
            {filteredHosts.map((kh) => {
              const displayHost = kh.port === 22 ? kh.hostname : `${kh.hostname}:${kh.port}`;

              return (
                <div
                  key={kh.id}
                  className="w-[280px] max-w-full group relative flex items-center justify-between p-3 rounded-2xl border border-border/60 bg-card/40 hover:bg-muted/10 hover:border-border transition-all"
                >
                  {/* Left: Icon + Host */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-purple-600/90 text-white shrink-0 shadow-sm">
                      <HugeiconsIcon icon={FingerPrintIcon} strokeWidth={2} className="size-5" />
                    </div>
                    <div
                      className="text-xs font-semibold text-foreground truncate font-mono min-w-0 flex-1"
                      title={displayHost}
                    >
                      {displayHost}
                    </div>
                  </div>

                  {/* Right: Delete Action */}
                  <div className="flex items-center shrink-0 ml-2">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setHostToDelete(kh)}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                      title="Remove known host"
                    >
                      <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} className="size-3" />
                      <span className="sr-only">Remove known host</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {hostToDelete && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-sm rounded-2xl border border-border/80 bg-card p-5 shadow-2xl space-y-4 select-none">
            <div className="flex size-10 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} className="size-5" />
            </div>

            <div>
              <h3 className="text-sm font-semibold text-foreground font-heading">
                Remove known host?
              </h3>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                Are you sure you want to remove{" "}
                <span className="font-mono font-medium text-foreground">
                  {hostToDelete.hostname}:{hostToDelete.port}
                </span>{" "}
                from your known hosts? You will be prompted to verify its host key next time you
                connect.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setHostToDelete(null)}
                disabled={isDeleting}
                className="cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={confirmDelete}
                disabled={isDeleting}
                className="gap-1.5 cursor-pointer"
              >
                <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} className="size-3.5" />
                <span>{isDeleting ? "Removing..." : "Remove"}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
