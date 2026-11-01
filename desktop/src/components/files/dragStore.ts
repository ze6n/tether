export interface DragItemDescriptor {
  path: string;
  name: string;
  is_dir: boolean;
  size?: number;
}

export interface ActiveDragSession {
  sourcePane: "local" | "remote";
  items: DragItemDescriptor[];
}

let activeDragSession: ActiveDragSession | null = null;

export const setDragSession = (session: ActiveDragSession | null) => {
  activeDragSession = session;
};

export const getDragSession = (): ActiveDragSession | null => {
  return activeDragSession;
};

export const clearDragSession = () => {
  activeDragSession = null;
};
