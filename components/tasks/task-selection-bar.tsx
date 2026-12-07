"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { TaskActionGroups } from "@/components/tasks/task-context-menu";
import { TaskCommandPalette } from "@/components/tasks/task-command-palette";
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
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  return createPortal(
    <>
      <div
        data-task-selection-bar
        className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-bg-elevated/95 py-1 pl-4 pr-1 text-xs text-fg-primary shadow-xl backdrop-blur-sm"
      >
        <span>{tasks.length} selected</span>
        <button
          type="button"
          onClick={() => setIsPaletteOpen(true)}
          className="ml-2 flex cursor-pointer items-center gap-1.5 rounded-full bg-bg-secondary px-3 py-1.5 transition-colors hover:bg-border"
        >
          Actions
        </button>
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear selection"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-primary"
        >
          <X size={14} />
        </button>
      </div>
      {isPaletteOpen && (
        <TaskCommandPalette
          groups={buildActions(tasks)}
          contextLabel={`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`}
          onClose={() => setIsPaletteOpen(false)}
        />
      )}
    </>,
    document.body,
  );
}
