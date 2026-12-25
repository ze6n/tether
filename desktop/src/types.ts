type TabType = "new-tab" | "terminal" | "ssh";

export interface Tab {
  id: string;
  title: string;
  type?: TabType;
  hostId?: string;
  osName?: string;
  cwd?: string;
}
