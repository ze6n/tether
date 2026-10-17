import React, { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

interface TerminalViewProps {
  tabId: string;
  hostId?: string;
  isActive: boolean;
  onExit?: () => void;
  onTitleChange?: (title: string) => void;
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  tabId,
  hostId,
  isActive,
  onExit,
  onTitleChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const onTitleChangeRef = useRef(onTitleChange);
  onTitleChangeRef.current = onTitleChange;

  useEffect(() => {
    if (!containerRef.current) return;

    let isDisposed = false;
    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    // Create xterm terminal matching Taupe theme
    const terminal = new Terminal({
      cursorBlink: true,
      cursorStyle: "block",
      fontSize: 13,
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
    terminal.open(containerRef.current);

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;

    // Handle macOS copy / paste shortcuts cleanly
    terminal.attachCustomKeyEventHandler((e) => {
      // Cmd+C to copy when there is selection
      if (
        (e.metaKey || e.ctrlKey) &&
        (e.key.toLowerCase() === "c" || e.code === "KeyC") &&
        terminal.hasSelection()
      ) {
        navigator.clipboard.writeText(terminal.getSelection());
        return false;
      }
      // Cmd+V to paste
      if (
        (e.metaKey || e.ctrlKey) &&
        (e.key.toLowerCase() === "v" || e.code === "KeyV") &&
        e.type === "keydown"
      ) {
        navigator.clipboard.readText().then((text) => {
          if (text) {
            invoke("write_pty", { id: tabId, data: text }).catch(console.error);
          }
        });
        return false;
      }
      return true;
    });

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
    } catch (_) {}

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
        if (hostId) {
          invoke("spawn_ssh_session", {
            id: tabId,
            hostId,
            cols: initialCols,
            rows: initialRows,
          }).catch((err) => {
            console.error("Failed to spawn SSH session:", err);
            terminal.writeln(`\r\n\x1b[31m[SSH Connection Error]\x1b[0m ${err}`);
          });
        } else {
          invoke("spawn_pty", {
            id: tabId,
            cols: initialCols,
            rows: initialRows,
          }).catch((err) => {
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

    // Handle container resize
    const resizeObserver = new ResizeObserver(() => {
      if (containerRef.current && containerRef.current.clientWidth > 0 && containerRef.current.clientHeight > 0) {
        try {
          fitAddon.fit();
          const cols = Math.max(20, terminal.cols || 80);
          const rows = Math.max(5, terminal.rows || 24);
          invoke("resize_pty", { id: tabId, cols, rows }).catch(console.error);
        } catch (_) {}
      }
    });

    resizeObserver.observe(containerRef.current);

    return () => {
      isDisposed = true;
      dataDisposable.dispose();
      resizeObserver.disconnect();
      if (unlistenOutput) unlistenOutput();
      if (unlistenExit) unlistenExit();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [tabId, hostId]);

  // When tab becomes active, re-fit terminal and refocus
  useEffect(() => {
    if (isActive && terminalRef.current && fitAddonRef.current) {
      const timer = setTimeout(() => {
        try {
          fitAddonRef.current?.fit();
          terminalRef.current?.focus();
        } catch (_) {}
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isActive]);

  return (
    <div
      ref={containerRef}
      className="terminal-container w-full h-full p-2 bg-[#0c0a09] overflow-hidden"
    />
  );
};
