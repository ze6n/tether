import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "motion/react";
import { TerminalSidebar } from "./terminal/TerminalSidebar";

interface TerminalViewProps {
  tabId: string;
  hostId?: string;
  cwd?: string;
  isActive: boolean;
  isSidebarOpen?: boolean;
  onCloseSidebar?: () => void;
  onExit?: () => void;
  onTitleChange?: (title: string) => void;
}

export const DEFAULT_FONT_SIZE = 13;
export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 36;
export const FONT_SIZE_STEP = 1;
export const TERMINAL_FONT_SIZE_KEY = "ssh_client_terminal_font_size";
export const TERMINAL_ZOOM_EVENT = "terminal-font-size-changed";

export function getStoredFontSize(): number {
  if (typeof window === "undefined" || !window.localStorage) return DEFAULT_FONT_SIZE;
  try {
    const val = localStorage.getItem(TERMINAL_FONT_SIZE_KEY);
    if (!val) return DEFAULT_FONT_SIZE;
    const parsed = parseInt(val, 10);
    if (isNaN(parsed) || parsed < MIN_FONT_SIZE || parsed > MAX_FONT_SIZE) {
      return DEFAULT_FONT_SIZE;
    }
    return parsed;
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  tabId,
  hostId,
  cwd,
  isActive,
  isSidebarOpen = false,
  onCloseSidebar,
  onExit,
  onTitleChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const applyZoomRef = useRef<((action: "in" | "out" | "reset") => void) | null>(null);
  const syncSizeRef = useRef<((options?: { immediatePty?: boolean }) => void) | null>(null);

  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const onTitleChangeRef = useRef(onTitleChange);
  onTitleChangeRef.current = onTitleChange;

  const [isConnected, setIsConnected] = useState(!hostId);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let isDisposed = false;
    let isPasting = false;
    let isSessionReady = false;
    let resizeRafId: number | null = null;
    let ptyResizeTimer: ReturnType<typeof setTimeout> | null = null;
    const lastSentSize = { cols: 0, rows: 0 };
    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const initialFontSize = getStoredFontSize();

    // Create xterm terminal matching Taupe theme
    const terminal = new Terminal({
      cursorBlink: true,
      cursorStyle: "block",
      fontSize: initialFontSize,
      lineHeight: 1.25,
      fontFamily:
        'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
      theme: {
        background: "#0c0a09", // taupe-950
        foreground: "#fbfaf9", // taupe-50
        cursor: "#fbfaf9",
        cursorAccent: "#0c0a09",
        selectionBackground: "rgba(255, 255, 255, 0.2)",
        selectionForeground: "#ffffff",
        black: "#0c0a09",
        red: "#ef4444",
        green: "#22c55e",
        yellow: "#eab308",
        blue: "#3b82f6",
        magenta: "#ec4899",
        cyan: "#06b6d4",
        white: "#fbfaf9",
        brightBlack: "#78716c",
        brightRed: "#f87171",
        brightGreen: "#4ade80",
        brightYellow: "#fde047",
        brightBlue: "#60a5fa",
        brightMagenta: "#f472b6",
        brightCyan: "#22d3ee",
        brightWhite: "#ffffff",
      },
      allowTransparency: true,
      scrollback: 10000,
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(container);

    // Override FitAddon proposeDimensions to account for container padding and eliminate partial row rendering
    fitAddon.proposeDimensions = () => {
      if (!terminal.element || !terminal.element.parentElement) {
        return undefined;
      }
      const core = (terminal as any)._core;
      const dims = core?._renderService?.dimensions;
      if (!dims || dims.css.cell.width === 0 || dims.css.cell.height === 0) {
        return undefined;
      }

      const parent = terminal.element.parentElement;
      const parentStyle = window.getComputedStyle(parent);
      const parentPadTop = parseFloat(parentStyle.paddingTop) || 0;
      const parentPadBottom = parseFloat(parentStyle.paddingBottom) || 0;
      const parentPadLeft = parseFloat(parentStyle.paddingLeft) || 0;
      const parentPadRight = parseFloat(parentStyle.paddingRight) || 0;

      const termStyle = window.getComputedStyle(terminal.element);
      const termPadTop = parseFloat(termStyle.paddingTop) || 0;
      const termPadBottom = parseFloat(termStyle.paddingBottom) || 0;
      const termPadLeft = parseFloat(termStyle.paddingLeft) || 0;
      const termPadRight = parseFloat(termStyle.paddingRight) || 0;

      const scrollbarWidth =
        terminal.options.scrollback === 0
          ? 0
          : (terminal.options as any).overviewRuler?.width || 14;

      const availHeight =
        parent.clientHeight -
        parentPadTop -
        parentPadBottom -
        termPadTop -
        termPadBottom;

      const availWidth =
        parent.clientWidth -
        parentPadLeft -
        parentPadRight -
        termPadLeft -
        termPadRight -
        scrollbarWidth;

      if (availHeight <= 0 || availWidth <= 0) {
        return undefined;
      }

      const cols = Math.max(20, Math.floor(availWidth / dims.css.cell.width));
      const rows = Math.max(5, Math.floor(availHeight / dims.css.cell.height));

      return { cols, rows };
    };

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;

    const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

    const sendPtyResize = (cols: number, rows: number) => {
      if (isDisposed || !isSessionReady) return;
      if (cols === lastSentSize.cols && rows === lastSentSize.rows) return;
      lastSentSize.cols = cols;
      lastSentSize.rows = rows;
      invoke("resize_pty", { id: tabId, cols, rows }).catch(console.error);
    };

    // Fit terminal immediately when visible; debounce remote PTY resize during drag to prevent SIGWINCH floods
    const syncSize = ({ immediatePty = false }: { immediatePty?: boolean } = {}) => {
      if (isDisposed || container.clientWidth <= 0 || container.clientHeight <= 0) {
        return;
      }
      try {
        fitAddon.fit();
        const cols = Math.max(20, terminal.cols || 80);
        const rows = Math.max(5, terminal.rows || 24);
        if (immediatePty) {
          if (ptyResizeTimer !== null) {
            clearTimeout(ptyResizeTimer);
            ptyResizeTimer = null;
          }
          sendPtyResize(cols, rows);
        } else if (cols !== lastSentSize.cols || rows !== lastSentSize.rows) {
          if (ptyResizeTimer !== null) {
            clearTimeout(ptyResizeTimer);
          }
          ptyResizeTimer = setTimeout(() => {
            ptyResizeTimer = null;
            const latestCols = Math.max(20, terminal.cols || 80);
            const latestRows = Math.max(5, terminal.rows || 24);
            sendPtyResize(latestCols, latestRows);
          }, 75);
        }
      } catch {}
    };
    syncSizeRef.current = syncSize;

    const applyZoom = (action: "in" | "out" | "reset") => {
      const currentSize = terminal.options.fontSize ?? DEFAULT_FONT_SIZE;
      let nextSize = currentSize;

      if (action === "in") {
        nextSize = Math.min(MAX_FONT_SIZE, currentSize + FONT_SIZE_STEP);
      } else if (action === "out") {
        nextSize = Math.max(MIN_FONT_SIZE, currentSize - FONT_SIZE_STEP);
      } else if (action === "reset") {
        nextSize = DEFAULT_FONT_SIZE;
      }

      if (nextSize === currentSize) return;

      terminal.options.fontSize = nextSize;
      try {
        localStorage.setItem(TERMINAL_FONT_SIZE_KEY, nextSize.toString());
      } catch {}

      // Notify any other active/background terminal tabs to synchronize font size
      window.dispatchEvent(
        new CustomEvent<number>(TERMINAL_ZOOM_EVENT, { detail: nextSize })
      );

      syncSize({ immediatePty: true });
    };
    applyZoomRef.current = applyZoom;

    // Cross-tab synchronization listener
    const handleZoomSync = (e: Event) => {
      const customEvent = e as CustomEvent<number>;
      const newSize = customEvent.detail;
      if (typeof newSize === "number" && terminal.options.fontSize !== newSize) {
        terminal.options.fontSize = newSize;
        syncSize({ immediatePty: true });
      }
    };
    window.addEventListener(TERMINAL_ZOOM_EVENT, handleZoomSync);

    const doPaste = () => {
      if (isPasting) return;
      isPasting = true;
      invoke<string>("read_clipboard")
        .then((text) => {
          if (text) {
            // terminal.paste() formats bracketed paste sequences and converts newlines correctly
            terminal.paste(text);
          }
        })
        .catch((err) => console.error("Failed to read clipboard:", err))
        .finally(() => {
          // Debounce briefly to prevent key repeats from queueing overlapping paste calls
          setTimeout(() => {
            isPasting = false;
          }, 100);
        });
    };

    // Handle cross-platform copy / paste and zooming shortcuts cleanly
    terminal.attachCustomKeyEventHandler((e) => {
      const isModifier = isMac ? e.metaKey : e.ctrlKey;

      // New tab shortcut: Cmd+T on macOS, Ctrl+T on Windows/Linux (bubble to window listener without xterm handling)
      if (
        isModifier &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key.toLowerCase() === "t" || e.code === "KeyT")
      ) {
        return false;
      }

      // Tab switching shortcuts: Cmd+1..9 on macOS, Ctrl+1..9 on Windows/Linux (bubble to window listener without xterm handling)
      const isDigit =
        e.code.match(/^(?:Digit|Numpad)[1-9]$/) !== null ||
        (e.key >= "1" && e.key <= "9");
      if (isModifier && !e.altKey && !e.shiftKey && isDigit) {
        return false;
      }

      // Terminal zoom shortcuts (Cmd on macOS, Ctrl on Windows/Linux)
      if (isModifier && !e.altKey) {
        // Zoom In: '=' or '+' or 'Equal' or 'NumpadAdd'
        if (
          e.key === "=" ||
          e.key === "+" ||
          e.code === "Equal" ||
          e.code === "NumpadAdd"
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === "keydown") {
            applyZoom("in");
          }
          return false;
        }

        // Zoom Out: '-' or '_' or 'Minus' or 'NumpadSubtract'
        if (
          e.key === "-" ||
          e.key === "_" ||
          e.code === "Minus" ||
          e.code === "NumpadSubtract"
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === "keydown") {
            applyZoom("out");
          }
          return false;
        }

        // Reset Zoom: '0' or 'Digit0' or 'Numpad0' (without Shift)
        if (
          !e.shiftKey &&
          (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === "keydown") {
            applyZoom("reset");
          }
          return false;
        }
      }

      // Copy shortcut (Cmd+C on macOS, Ctrl+C / Ctrl+Shift+C on Windows/Linux)
      if (
        (isModifier || (!isMac && e.ctrlKey && e.shiftKey)) &&
        (e.key.toLowerCase() === "c" || e.code === "KeyC") &&
        !e.altKey
      ) {
        if (terminal.hasSelection()) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === "keydown") {
            const selection = terminal.getSelection();
            invoke("write_clipboard", { text: selection }).catch((err) =>
              console.error("Failed to write to clipboard:", err)
            );
          }
          return false;
        }
        // Cmd+C with no selection on macOS should do nothing
        if (isMac && e.metaKey) {
          e.preventDefault();
          return false;
        }
        // Ctrl+C with no selection (or on macOS where Ctrl+C is pressed) sends SIGINT (\x03)
        return true;
      }

      // Paste shortcut (Cmd+V on macOS, Ctrl+V / Ctrl+Shift+V on Windows/Linux)
      if (
        (isModifier || (!isMac && e.ctrlKey && e.shiftKey)) &&
        (e.key.toLowerCase() === "v" || e.code === "KeyV") &&
        !e.altKey
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "keydown") {
          doPaste();
        }
        return false;
      }

      // Word navigation: Alt+Left/Right (Option on macOS) or Ctrl+Left/Right
      // Uses universal readline sequences (ESC b / ESC f) instead of raw CSI sequences
      // which print unhandled characters like ";3D" in shells like zsh.
      const isArrowLeft = e.key === "ArrowLeft" || e.code === "ArrowLeft";
      const isArrowRight = e.key === "ArrowRight" || e.code === "ArrowRight";
      const isWordMod =
        !e.shiftKey &&
        ((e.altKey && !e.ctrlKey && !e.metaKey) || (e.ctrlKey && !e.altKey && !e.metaKey));

      if (isWordMod && isArrowLeft) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "keydown") {
          terminal.input("\x1bb");
        }
        return false;
      }

      if (isWordMod && isArrowRight) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "keydown") {
          terminal.input("\x1bf");
        }
        return false;
      }

      // Line navigation on macOS: Cmd+Left/Right -> beginning-of-line (\x01) / end-of-line (\x05)
      if (isMac && e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey) {
        if (isArrowLeft) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === "keydown") {
            terminal.input("\x01");
          }
          return false;
        }
        if (isArrowRight) {
          e.preventDefault();
          e.stopPropagation();
          if (e.type === "keydown") {
            terminal.input("\x05");
          }
          return false;
        }
      }

      // Word deletion: Option+Backspace on macOS, Ctrl+Backspace on Windows/Linux -> Ctrl+W (\x17)
      const isBackspace = e.key === "Backspace" || e.code === "Backspace";
      if (
        ((isMac && e.altKey && !e.metaKey && !e.ctrlKey) ||
          (!isMac && e.ctrlKey && !e.altKey && !e.metaKey)) &&
        !e.shiftKey &&
        isBackspace
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "keydown") {
          terminal.input("\x17");
        }
        return false;
      }

      // Line deletion on macOS: Cmd+Backspace -> Ctrl+U (\x15)
      if (isMac && e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && isBackspace) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "keydown") {
          terminal.input("\x15");
        }
        return false;
      }

      return true;
    });

    // Capture and prevent native DOM paste events from triggering xterm's internal listener or double paste
    const handleNativePaste = (e: ClipboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      doPaste();
    };
    container.addEventListener("paste", handleNativePaste, true);

    // Wheel & pinch zooming (Cmd+Wheel on macOS, Ctrl+Wheel on Windows/Linux, trackpad pinch)
    let wheelDeltaAccumulator = 0;
    const WHEEL_THRESHOLD = 50;

    const handleWheel = (e: WheelEvent) => {
      const isZoomWheel = isMac ? (e.metaKey || e.ctrlKey) : e.ctrlKey;
      if (isZoomWheel) {
        e.preventDefault();
        e.stopPropagation();

        wheelDeltaAccumulator += e.deltaY;
        if (wheelDeltaAccumulator <= -WHEEL_THRESHOLD) {
          applyZoom("in");
          wheelDeltaAccumulator = 0;
        } else if (wheelDeltaAccumulator >= WHEEL_THRESHOLD) {
          applyZoom("out");
          wheelDeltaAccumulator = 0;
        }
      }
    };
    container.addEventListener("wheel", handleWheel, { passive: false });

    // Update tab title when terminal reports OSC title updates
    terminal.onTitleChange((title) => {
      if (title && title.trim().length > 0) {
        onTitleChangeRef.current?.(title.trim());
      }
    });

    // Send user keystrokes to Rust PTY or SSH
    const dataDisposable = terminal.onData((data) => {
      invoke("write_pty", { id: tabId, data }).catch(console.error);
    });

    // Measure initial layout
    try {
      fitAddon.fit();
    } catch {}

    const initialCols = Math.max(20, terminal.cols || 80);
    const initialRows = Math.max(5, terminal.rows || 24);

    // Initialize session with output listeners attached FIRST to avoid dropping output
    const initSession = async () => {
      try {
        // 1. Listen to streaming output
        unlistenOutput = await listen<string>(`pty-output-${tabId}`, (event) => {
          if (!isDisposed) {
            terminal.write(event.payload);
          }
        });

        if (isDisposed) return;

        const mountTime = Date.now();

        // 2. Listen to process exit (e.g. exit command or Ctrl+D)
        unlistenExit = await listen(`pty-exit-${tabId}`, () => {
          // Guard: Ignore premature exit events fired within 1s of mounting
          if (Date.now() - mountTime < 1000) {
            console.warn(`[TerminalView] Premature/stale pty-exit ignored for ${tabId}`);
            return;
          }
          console.log(`[TerminalView] pty-exit received for ${tabId}, closing tab`);
          if (!isDisposed) {
            onExitRef.current?.();
          }
        });

        if (isDisposed) return;

        // 3. Spawn process
        lastSentSize.cols = initialCols;
        lastSentSize.rows = initialRows;
        if (hostId) {
          invoke("spawn_ssh_session", {
            id: tabId,
            hostId,
            cols: initialCols,
            rows: initialRows,
          })
            .then(() => {
              if (!isDisposed) {
                isSessionReady = true;
                setIsConnected(true);
                syncSize({ immediatePty: true });
              }
            })
            .catch((err) => {
              console.error("Failed to spawn SSH session:", err);
              terminal.writeln(`\r\n\x1b[31m[SSH Connection Error]\x1b[0m ${err}`);
            });
        } else {
          invoke("spawn_pty", {
            id: tabId,
            cols: initialCols,
            rows: initialRows,
            cwd,
          })
            .then(() => {
              if (!isDisposed) {
                isSessionReady = true;
                setIsConnected(true);
                syncSize({ immediatePty: true });
              }
            })
            .catch((err) => {
              console.error("Failed to spawn PTY:", err);
              terminal.writeln(`\r\n\x1b[31m[PTY Spawn Error]\x1b[0m ${err}`);
            });
        }
      } catch (err: any) {
        if (!isDisposed) {
          terminal.writeln(`\r\n\x1b[31m[Session Init Error]\x1b[0m ${err?.message || err}`);
        }
      }
    };

    initSession();

    const handleRestart = (e: Event) => {
      const customEvent = e as CustomEvent<{ tabId: string }>;
      if (customEvent.detail?.tabId === tabId && hostId && !isDisposed) {
        isSessionReady = false;
        setIsConnected(false);
        terminal.writeln("\r\n\x1b[33m[SSH] Re-initiating connection...\x1b[0m");
        const cols = Math.max(20, terminal.cols || 80);
        const rows = Math.max(5, terminal.rows || 24);
        lastSentSize.cols = cols;
        lastSentSize.rows = rows;
        invoke("spawn_ssh_session", {
          id: tabId,
          hostId,
          cols,
          rows,
        })
          .then(() => {
            if (!isDisposed) {
              isSessionReady = true;
              setIsConnected(true);
              syncSize({ immediatePty: true });
            }
          })
          .catch((err) => {
            terminal.writeln(`\r\n\x1b[31m[SSH Connection Error]\x1b[0m ${err}`);
          });
      }
    };
    window.addEventListener("ssh-restart-session", handleRestart);

    // Handle container resize coalesced per animation frame
    const resizeObserver = new ResizeObserver(() => {
      if (resizeRafId !== null) return;
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = null;
        syncSize({ immediatePty: false });
      });
    });

    resizeObserver.observe(container);

    return () => {
      isDisposed = true;
      isSessionReady = false;
      applyZoomRef.current = null;
      syncSizeRef.current = null;
      if (resizeRafId !== null) {
        window.cancelAnimationFrame(resizeRafId);
        resizeRafId = null;
      }
      if (ptyResizeTimer !== null) {
        clearTimeout(ptyResizeTimer);
        ptyResizeTimer = null;
      }
      dataDisposable.dispose();
      resizeObserver.disconnect();
      container.removeEventListener("paste", handleNativePaste, true);
      container.removeEventListener("wheel", handleWheel);
      window.removeEventListener(TERMINAL_ZOOM_EVENT, handleZoomSync);
      window.removeEventListener("ssh-restart-session", handleRestart);
      if (unlistenOutput) unlistenOutput();
      if (unlistenExit) unlistenExit();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [tabId, hostId]);

  // Window-level zoom shortcut fallback when terminal tab is active but focus is outside xterm textarea
  useEffect(() => {
    if (!isActive) return;

    const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      const isModifier = isMac ? e.metaKey : e.ctrlKey;
      if (!isModifier || e.altKey) return;

      if (
        e.key === "=" ||
        e.key === "+" ||
        e.code === "Equal" ||
        e.code === "NumpadAdd"
      ) {
        e.preventDefault();
        e.stopPropagation();
        applyZoomRef.current?.("in");
      } else if (
        e.key === "-" ||
        e.key === "_" ||
        e.code === "Minus" ||
        e.code === "NumpadSubtract"
      ) {
        e.preventDefault();
        e.stopPropagation();
        applyZoomRef.current?.("out");
      } else if (
        !e.shiftKey &&
        (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")
      ) {
        e.preventDefault();
        e.stopPropagation();
        applyZoomRef.current?.("reset");
      }
    };

    window.addEventListener("keydown", handleWindowKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleWindowKeyDown, true);
    };
  }, [isActive]);

  // When tab becomes active, sync font size if changed while inactive, re-fit terminal and refocus
  useEffect(() => {
    if (isActive && terminalRef.current && fitAddonRef.current) {
      const storedFontSize = getStoredFontSize();
      if (terminalRef.current.options.fontSize !== storedFontSize) {
        terminalRef.current.options.fontSize = storedFontSize;
      }
      const timer = setTimeout(() => {
        syncSizeRef.current?.({ immediatePty: true });
        terminalRef.current?.focus();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isActive, tabId]);

  // Re-fit terminal when sidebar opens/closes to adapt column geometry immediately
  useEffect(() => {
    if (containerRef.current && fitAddonRef.current && terminalRef.current) {
      const fit = () => {
        syncSizeRef.current?.({ immediatePty: true });
      };
      const t1 = setTimeout(fit, 60);
      const t2 = setTimeout(fit, 250);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
  }, [isSidebarOpen, tabId]);

  return (
    <div className="flex w-full h-full overflow-hidden bg-[#0c0a09]">
      <div
        ref={containerRef}
        className="terminal-container flex-1 h-full min-w-0 p-2 overflow-hidden"
      />
      <AnimatePresence>
        {isSidebarOpen && (
          <motion.aside
            initial={{ opacity: 0, x: 20, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 20, scale: 0.98 }}
            transition={{
              type: "spring",
              stiffness: 420,
              damping: 30,
              mass: 0.8,
            }}
            className="w-80 my-2.5 mr-2.5 rounded-2xl border border-white/[0.10] bg-[#141211]/92 backdrop-blur-xl shadow-2xl shadow-black/70 flex flex-col shrink-0 overflow-hidden"
          >
            <TerminalSidebar
              tabId={tabId}
              hostId={hostId}
              isConnected={isConnected}
              onInsertCommand={(command) => {
                invoke("write_pty", { id: tabId, data: command }).catch(console.error);
              }}
              onClose={onCloseSidebar}
            />
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
};
