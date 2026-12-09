"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useCommandPalette } from "@/components/common/command-palette-provider";
import type { TaskActionGroups } from "@/components/tasks/task-context-menu";
import type { TaskCardData } from "@/lib/types/task";

export function TaskSelectionBar({
  tasks,
  buildActions,
  onClear,
}: {
  tasks: TaskCardData[];
  buildActions: (tasks: TaskCardData[]) => TaskActionGroups;
  onClear: () => void;
}) {
  const { openPalette, setSelection } = useCommandPalette();

  useEffect(() => {
    setSelection({
      label: `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`,
      buildGroups: () => buildActions(tasks),
    });
    return () => setSelection(null);
  }, [tasks, buildActions, setSelection]);

  return createPortal(
    <div
      data-task-selection-bar
      className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-md border border-border bg-bg-elevated/95 py-1 pl-3 pr-1 text-xs text-fg-primary shadow-xl backdrop-blur-sm"
    >
      <span>{tasks.length} selected</span>
      <button
        type="button"
        onClick={openPalette}
        className="ml-2 flex cursor-pointer items-center gap-1.5 rounded bg-bg-secondary px-2.5 py-1.5 transition-colors hover:bg-border"
      >
        Actions
        <kbd className="font-mono text-[10px] text-fg-muted">⇧⌘P</kbd>
      </button>
      <button
        type="button"
        onClick={onClear}
        aria-label="Clear selection"
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-primary"
      >
        <X size={14} />
      </button>
    </div>,
    document.body,
  );
}
