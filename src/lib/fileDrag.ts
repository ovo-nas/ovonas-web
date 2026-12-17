import type { DragEvent as ReactDragEvent } from "react";

import type { FileKind } from "../api/endpoints";

export const FILE_DRAG_MIME = "application/x-ovonas-files";

export interface DraggedEntry {
  poolId: string;
  poolName?: string;
  path: string;
  name: string;
  kind: FileKind;
}

export function setDraggedEntries(
  event: ReactDragEvent<HTMLElement>,
  entries: DraggedEntry[],
): void {
  event.dataTransfer.setData(FILE_DRAG_MIME, JSON.stringify(entries));
  event.dataTransfer.setData(
    "text/plain",
    entries.map((entry) => entry.name).join(", "),
  );
  event.dataTransfer.effectAllowed = "move";
}

export function hasDraggedFiles(event: ReactDragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes(FILE_DRAG_MIME);
}

export function getDraggedEntries(event: ReactDragEvent<HTMLElement>): DraggedEntry[] {
  try {
    const raw = event.dataTransfer.getData(FILE_DRAG_MIME);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DraggedEntry =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as DraggedEntry).poolId === "string" &&
        typeof (item as DraggedEntry).path === "string" &&
        typeof (item as DraggedEntry).name === "string" &&
        typeof (item as DraggedEntry).kind === "string",
    );
  } catch {
    return [];
  }
}
