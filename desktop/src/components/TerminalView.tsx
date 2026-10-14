import React, { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

interface TerminalViewProps {
  tabId: string;
  isActive: boolean;
  onExit?: () => void;
  onTitleChange?: (title: string) => void;
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  tabId,
  isActive,
  onExit,
  onTitleChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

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
        onTitleChange?.(title.trim());
      }
    });

    // Send user keystrokes to Rust PTY
    const dataDisposable = terminal.onData((data) => {
      invoke("write_pty", { id: tabId, data }).catch(console.error);
    });

    // Measure initial layout and spawn PTY process
    try {
      fitAddon.fit();
    } catch (_) {}

    const initialCols = Math.max(20, terminal.cols || 80);
    const initialRows = Math.max(5, terminal.rows || 24);

    invoke("spawn_pty", {
      id: tabId,
      cols: initialCols,
      rows: initialRows,
    }).catch((err) => console.error("Failed to spawn PTY:", err));

    // Listen to streaming PTY output
    listen<string>(`pty-output-${tabId}`, (event) => {
      if (!isDisposed) {
        terminal.write(event.payload);
      }
    }).then((unlisten) => {
      if (isDisposed) {
        unlisten();
      } else {
        unlistenOutput = unlisten;
      }
    });

    const mountTime = Date.now();

    // Listen to PTY exit (e.g. exit command or Ctrl+D)
    listen(`pty-exit-${tabId}`, () => {
      // Guard: Ignore premature exit events fired within 1s of mounting
      if (Date.now() - mountTime < 1000) {
        console.warn(`[TerminalView] Premature/stale pty-exit ignored for ${tabId}`);
        return;
      }
      console.log(`[TerminalView] pty-exit received for ${tabId}, notifying onExit`);
      if (!isDisposed) {
        onExit?.();
      }
    }).then((unlisten) => {
      if (isDisposed) {
        unlisten();
      } else {
        unlistenExit = unlisten;
      }
    });

    // Resize observer to dynamically update PTY dimensions
    const resizeObserver = new ResizeObserver(() => {
      if (!containerRef.current || containerRef.current.clientWidth === 0 || isDisposed) return;
      try {
        fitAddon.fit();
        if (terminal.cols > 0 && terminal.rows > 0) {
          invoke("resize_pty", {
            id: tabId,
            cols: terminal.cols,
            rows: terminal.rows,
          }).catch(console.error);
        }
      } catch (_) {}
    });

    resizeObserver.observe(containerRef.current);

    // Initial focus
    terminal.focus();

    return () => {
      isDisposed = true;
      resizeObserver.disconnect();
      dataDisposable.dispose();
      if (unlistenOutput) unlistenOutput();
      if (unlistenExit) unlistenExit();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [tabId]);

  // When tab becomes active, trigger fit and focus
  useEffect(() => {
    if (isActive && terminalRef.current && fitAddonRef.current && containerRef.current) {
      const timer = setTimeout(() => {
        try {
          fitAddonRef.current?.fit();
          if (terminalRef.current && terminalRef.current.cols > 0 && terminalRef.current.rows > 0) {
            invoke("resize_pty", {
              id: tabId,
              cols: terminalRef.current.cols,
              rows: terminalRef.current.rows,
            }).catch(console.error);
          }
        } catch (_) {}
        terminalRef.current?.focus();
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [isActive, tabId]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full p-2 bg-[#0c0a09] overflow-hidden"
    />
  );
};
