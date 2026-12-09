"use client";

import { useState, useSyncExternalStore } from "react";
import { Columns3, List } from "lucide-react";
import { KanbanBoard } from "@/components/tasks/kanban-board";
import { TaskSheetView, type SheetTask } from "@/components/tasks/task-sheet-view";
import type { SortOption } from "@/lib/task-enums";

type BoardView = "columns" | "list";

// localStorage never notifies us of changes we don't make ourselves.
const subscribeNoop = () => () => {};

/** localStorage key for persisting the board view mode. */
function viewKey(boardId: string) {
  return `board-view-${boardId}`;
}

interface Task {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate?: Date | null;
  points?: number | null;
  assignees: { id: string; name: string | null; image?: string | null }[];
  tags?: { name: string; color: string | null }[];
  board?: { id: string; name: string };
  boardId?: string;
  commentCount?: number;
  subtaskIds?: string[];
  subtaskTotal?: number;
  subtaskCompleted?: number;
}

interface Column {
  status: string;
  label: string;
  color: string;
  tasks: Task[];
}

interface Props {
  columns: Column[];
  /** Flat, server-ordered task list for the list (spreadsheet) view. */
  sheetTasks: SheetTask[];
  boardId: string;
  workspaceId: string;
  canCreate: boolean;
  canEdit?: boolean;
  boards?: { id: string; name: string }[];
  sprints?: { id: string; title: string }[];
  members?: {
    id: string;
    name: string | null;
    email?: string | null;
    image?: string | null;
  }[];
  tags?: { id: string; name: string; color: string | null }[];
  columnCounts?: Record<string, number>;
  columnPageSizes?: Record<string, number>;
  columnFilters?: {
    q?: string;
    priorities?: string[];
    tagFilters?: string[];
    assigneeFilters?: string[];
    sorts?: SortOption[];
  };
}

export function BoardViews({
  columns,
  sheetTasks,
  boardId,
  workspaceId,
  canCreate,
  canEdit = false,
  boards,
  sprints,
  members,
  tags,
  columnCounts,
  columnPageSizes,
  columnFilters,
}: Props) {
  // The saved view is read via useSyncExternalStore so the first (hydration)
  // render matches the server ("columns"); the saved view applies right after.
  const saved = useSyncExternalStore(
    subscribeNoop,
    () => localStorage.getItem(viewKey(boardId)),
    () => null,
  );
  const [chosen, setChosen] = useState<BoardView | null>(null);
  // "sheet" was the list view's name before it replaced the old list.
  const view: BoardView = chosen ?? (saved === "list" || saved === "sheet" ? "list" : "columns");

  function setView(next: BoardView) {
    setChosen(next);
    localStorage.setItem(viewKey(boardId), next);
  }

  return (
    <div>
      {/* View toggle */}
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-md border border-border bg-bg-secondary/50 p-0.5">
          <button
            onClick={() => setView("columns")}
            className={`flex cursor-pointer items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              view === "columns" ? "bg-bg-elevated text-fg-primary shadow-sm" : "text-fg-muted hover:text-fg-secondary"
            }`}
          >
            <Columns3 size={13} />
            Columns
          </button>
          <button
            onClick={() => setView("list")}
            className={`flex cursor-pointer items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              view === "list" ? "bg-bg-elevated text-fg-primary shadow-sm" : "text-fg-muted hover:text-fg-secondary"
            }`}
          >
            <List size={13} />
            List
          </button>
        </div>
      </div>

      {/* Opaque surface so the page's dotted grid doesn't show through the views. */}
      <div className="rounded-lg bg-bg-primary">
        {view === "list" ? (
          <TaskSheetView
            // Remount when filters/sort change so rows pick up the new server order.
            key={JSON.stringify(columnFilters ?? {})}
            tasks={sheetTasks}
            workspaceId={workspaceId}
            boardId={boardId}
            canEdit={canEdit}
            canCreate={canCreate}
            members={members}
            tags={tags}
            sprints={sprints}
          />
        ) : (
          <KanbanBoard
            columns={columns}
            boardId={boardId}
            variant="detailed"
            workspaceId={workspaceId}
            canCreate={canCreate}
            boards={boards}
            sprints={sprints}
            members={members}
            tags={tags}
            columnCounts={columnCounts}
            columnPageSizes={columnPageSizes}
            columnFilters={columnFilters}
          />
        )}
      </div>
    </div>
  );
}
