"use client";

import { DragDropContext, Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { useCallback, useEffect, useRef, useState, useTransition, useMemo } from "react";
import { updateTaskStatus } from "@/lib/actions/task";
import { CreateTaskForm } from "@/components/tasks/create-task-form";
import { TaskCard } from "@/components/tasks/task-card";
import type { TaskActionBuilder } from "@/components/tasks/task-context-menu";
import { TaskSelectionBar } from "@/components/tasks/task-selection-bar";
import type { TaskCardData } from "@/lib/types/task";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import type { SortOption } from "@/lib/task-enums";
import { useColumnPagination } from "@/components/tasks/use-column-pagination";
import { useTaskCardActions } from "@/components/tasks/use-task-card-actions";

const DEFAULT_PAGE_SIZE = 5;

/** Tasks in this status are hidden until the user opts in. */
const COLLAPSED_STATUS = "COMPLETED";

interface Column {
  status: string;
  label: string;
  color: string;
  tasks: TaskCardData[];
}

export function KanbanBoard({
  columns,
  boardId,
  workspaceId,
  canCreate,
  variant = "simple",
  boards,
  assigneeId,
  sprintId,
  sprints,
  members,
  tags,
  columnCounts,
  columnPageSizes,
  columnFilters,
  // Legacy props for backward compatibility
  completedCount,
  completedFilters,
  loadPage,
  renderCreateButton,
}: {
  columns: Column[];
  boardId: string;
  workspaceId: string;
  canCreate: boolean;
  variant?: "simple" | "detailed";
  boards?: { id: string; name: string }[];
  assigneeId?: string;
  sprintId?: string;
  sprints?: { id: string; title: string }[];
  members?: {
    id: string;
    name: string | null;
    email?: string | null;
    image?: string | null;
  }[];
  tags?: { id: string; name: string; color: string | null }[];
  /** Total task count per status (e.g. { NOT_STARTED: 45, COMPLETED: 120 }) */
  columnCounts?: Record<string, number>;
  /** Page size per status (e.g. { NOT_STARTED: 20, COMPLETED: 10 }) */
  columnPageSizes?: Record<string, number>;
  /** Filters to pass when loading paginated tasks */
  columnFilters?: {
    q?: string;
    priorities?: string[];
    tagFilters?: string[];
    assigneeFilters?: string[];
    sprintId?: string;
    assigneeUserId?: string;
    sorts?: SortOption[];
  };
  /** @deprecated Use columnCounts instead */
  completedCount?: number;
  /** @deprecated Use columnFilters instead */
  completedFilters?: {
    q?: string;
    priorities?: string[];
    tagFilters?: string[];
    assigneeFilters?: string[];
  };
  /** Custom loader for paginated tasks (e.g. dashboard "my tasks" view) */
  loadPage?: (status: string, offset: number, limit: number) => Promise<TaskCardData[]>;
  /** Custom create button renderer per column (overrides built-in CreateTaskForm) */
  renderCreateButton?: (status: string) => React.ReactNode;
}) {
  const [isPending, startTransition] = useTransition();

  // Normalize: merge legacy props into the new per-column maps
  const effectiveCounts = useMemo(() => {
    if (columnCounts) return columnCounts;
    if (completedCount != null) return { COMPLETED: completedCount };
    return {};
  }, [columnCounts, completedCount]);

  const effectivePageSizes = useMemo(() => {
    if (columnPageSizes) return columnPageSizes;
    if (completedCount != null) return { COMPLETED: 10 };
    return {};
  }, [columnPageSizes, completedCount]);

  const effectiveFilters = columnFilters ?? completedFilters;

  const { localColumns, paginationState, goToPage, setLocalColumns } = useColumnPagination({
    columns,
    effectiveCounts,
    effectivePageSizes,
    effectiveFilters,
    boardId,
    workspaceId,
    loadPage,
  });

  // Track which task is hovered to highlight its subtasks
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);

  const [showCompleted, setShowCompleted] = useState(false);

  // Build a set of subtask IDs for the currently hovered task
  const highlightedIds = useMemo(() => {
    if (!hoveredTaskId) return new Set<string>();
    for (const col of localColumns) {
      const task = col.tasks.find((t) => t.id === hoveredTaskId);
      if (task?.subtaskIds && task.subtaskIds.length > 0) {
        return new Set(task.subtaskIds);
      }
    }
    return new Set<string>();
  }, [hoveredTaskId, localColumns]);

  const updateLocalTask = useCallback(
    (taskId: string, patch: Partial<TaskCardData>) =>
      setLocalColumns((prev) => {
        const task = prev.flatMap((col) => col.tasks).find((t) => t.id === taskId);
        if (!task) return prev;
        const updated = { ...task, ...patch };
        const hasLeftBoard = Boolean(boardId) && patch.boardId !== undefined && patch.boardId !== boardId;
        return prev.map((col) => {
          const isHome = col.tasks.some((t) => t.id === taskId);
          if (hasLeftBoard || col.status !== updated.status) {
            return isHome ? { ...col, tasks: col.tasks.filter((t) => t.id !== taskId) } : col;
          }
          return {
            ...col,
            tasks: isHome ? col.tasks.map((t) => (t.id === taskId ? updated : t)) : [updated, ...col.tasks],
          };
        });
      }),
    [setLocalColumns, boardId],
  );

  const boardRef = useRef<HTMLDivElement>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const toggleSelected = useCallback(
    (taskId: string) =>
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (!next.delete(taskId)) next.add(taskId);
        return next;
      }),
    [],
  );

  useEffect(() => {
    if (selectedIds.size === 0) return;
    const clearOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) clearSelection();
    };
    const clearOnOutsidePointer = (e: PointerEvent) => {
      const target = e.target as Element;
      const isOwnCard = boardRef.current?.contains(target) && target.closest("[data-task-card]");
      if (!isOwnCard && !target.closest("[data-task-context-menu], [data-task-selection-bar]")) clearSelection();
    };
    document.addEventListener("keydown", clearOnEscape);
    document.addEventListener("pointerdown", clearOnOutsidePointer);
    return () => {
      document.removeEventListener("keydown", clearOnEscape);
      document.removeEventListener("pointerdown", clearOnOutsidePointer);
    };
  }, [selectedIds.size, clearSelection]);

  const removeLocalTask = useCallback(
    (taskId: string) => {
      setLocalColumns((prev) => prev.map((col) => ({ ...col, tasks: col.tasks.filter((t) => t.id !== taskId) })));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        return next.delete(taskId) ? next : prev;
      });
    },
    [setLocalColumns],
  );

  const buildActionsForTasks = useTaskCardActions({
    workspaceId,
    members,
    tags,
    boards,
    onTaskChange: updateLocalTask,
    onTaskRemove: removeLocalTask,
  });

  const selectedTasks = useMemo(
    () => localColumns.flatMap((col) => col.tasks).filter((t) => selectedIds.has(t.id)),
    [localColumns, selectedIds],
  );

  const buildTaskActions: TaskActionBuilder = useCallback(
    (task) => buildActionsForTasks(selectedIds.has(task.id) ? selectedTasks : [task]),
    [buildActionsForTasks, selectedIds, selectedTasks],
  );

  function onDragEnd(result: DropResult) {
    if (!result.destination) return;
    const newStatus = result.destination.droppableId;
    const oldStatus = result.source.droppableId;
    const taskId = result.draggableId;
    if (oldStatus === newStatus) return;

    // Optimistic update: move the task locally
    setLocalColumns((prev) =>
      prev.map((col) => {
        if (col.status === oldStatus) {
          return { ...col, tasks: col.tasks.filter((t) => t.id !== taskId) };
        }
        if (col.status === newStatus) {
          const task = prev.find((c) => c.status === oldStatus)?.tasks.find((t) => t.id === taskId);
          if (task) {
            const updated = { ...task, status: newStatus };
            const newTasks = [...col.tasks];
            newTasks.splice(result.destination!.index, 0, updated);
            return { ...col, tasks: newTasks };
          }
        }
        return col;
      }),
    );

    startTransition(async () => {
      const formData = new FormData();
      formData.set("taskId", taskId);
      formData.set("status", newStatus);
      formData.set("workspaceId", workspaceId);
      await updateTaskStatus(null, formData);
    });
  }

  /** Build the page number buttons, collapsing middle pages with ellipsis. */
  function pageNumbers(currentPage: number, totalPages: number): (number | "ellipsis")[] {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | "ellipsis")[] = [1];
    if (currentPage > 3) pages.push("ellipsis");
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 1, currentPage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (currentPage < totalPages - 2) pages.push("ellipsis");
    pages.push(totalPages);
    return pages;
  }

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <div ref={boardRef} className={`grid gap-4 lg:grid-cols-4 ${isPending ? "opacity-70" : ""}`}>
        {localColumns.map((column) => {
          const colState = paginationState[column.status];
          const isCollapsible = column.status === COLLAPSED_STATUS;
          const isCollapsed = isCollapsible && !showCompleted;
          const hasPagination = !!colState && !isCollapsed;
          const currentPage = colState?.page ?? 1;
          const isPageLoading = colState?.isLoading ?? false;
          const pageSize = effectivePageSizes[column.status] ?? DEFAULT_PAGE_SIZE;
          const totalCount = effectiveCounts[column.status] ?? column.tasks.length;
          const totalPages = hasPagination ? Math.ceil(totalCount / pageSize) : 1;
          const visibleTasks = isCollapsed ? [] : column.tasks;

          return (
            <div key={column.status} className="rounded-lg p-2" style={{ backgroundColor: column.color + "08" }}>
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="h-2 w-2 rounded-full" style={{ backgroundColor: column.color }} />
                  <h3 className="text-xs font-medium text-fg-secondary">{column.label}</h3>
                  <span className="text-[11px] text-fg-muted">{totalCount}</span>
                  {/* Compact prev/next arrows next to the header */}
                  {hasPagination && (
                    <div className="flex items-center gap-0.5">
                      <button
                        onClick={() => goToPage(column.status, currentPage - 1)}
                        disabled={currentPage === 1 || isPageLoading}
                        className="cursor-pointer rounded p-0.5 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-secondary disabled:opacity-30"
                        aria-label="Previous page"
                      >
                        <ChevronLeft size={12} />
                      </button>
                      <button
                        onClick={() => goToPage(column.status, currentPage + 1)}
                        disabled={currentPage === totalPages || isPageLoading}
                        className="cursor-pointer rounded p-0.5 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-secondary disabled:opacity-30"
                        aria-label="Next page"
                      >
                        <ChevronRight size={12} />
                      </button>
                    </div>
                  )}
                </div>
                {renderCreateButton ? (
                  renderCreateButton(column.status)
                ) : canCreate ? (
                  <CreateTaskForm
                    workspaceId={workspaceId}
                    boardId={boardId || undefined}
                    boards={boards}
                    defaultStatus={column.status}
                    assigneeId={assigneeId}
                    sprintId={sprintId}
                    sprints={sprints}
                    members={members}
                    tags={tags}
                    compact
                  />
                ) : null}
              </div>

              <Droppable droppableId={column.status}>
                {(provided, snapshot) => (
                  <div
                    ref={provided.innerRef}
                    {...provided.droppableProps}
                    className={`min-h-[60px] space-y-2 rounded-md p-1 transition-colors ${
                      snapshot.isDraggingOver ? "bg-accent/5 ring-1 ring-accent/20" : ""
                    } ${isPageLoading ? "opacity-50" : ""}`}
                  >
                    {visibleTasks.map((task, index) => (
                      <Draggable key={task.id} draggableId={task.id} index={index}>
                        {(provided, snapshot) => (
                          <div
                            ref={provided.innerRef}
                            {...provided.draggableProps}
                            {...provided.dragHandleProps}
                            className={snapshot.isDragging ? "opacity-90" : ""}
                          >
                            <TaskCard
                              task={task}
                              variant={variant}
                              workspaceId={workspaceId}
                              highlighted={highlightedIds.has(task.id)}
                              onHoverChange={setHoveredTaskId}
                              buildActions={buildTaskActions}
                              isSelected={selectedIds.has(task.id)}
                              onSelectToggle={toggleSelected}
                              className={snapshot.isDragging ? "border-accent/40 shadow-lg shadow-accent/10" : ""}
                            />
                          </div>
                        )}
                      </Draggable>
                    ))}
                    {provided.placeholder}

                    {visibleTasks.length === 0 && !isCollapsed && !snapshot.isDraggingOver && (
                      <p className="py-4 text-center text-[11px] text-fg-muted">No tasks</p>
                    )}
                  </div>
                )}
              </Droppable>

              {isCollapsible && totalCount > 0 && (
                <button
                  onClick={() => setShowCompleted((prev) => !prev)}
                  className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-md border border-dashed border-border py-1.5 text-[11px] text-fg-muted transition-colors hover:border-accent/30 hover:text-fg-secondary"
                >
                  {showCompleted ? (
                    <>
                      <ChevronUp size={12} />
                      Hide completed
                    </>
                  ) : (
                    <>
                      <ChevronDown size={12} />
                      Load {totalCount} completed
                    </>
                  )}
                </button>
              )}

              {/* Page pagination at the bottom of paginated columns */}
              {hasPagination && (
                <div className="mt-2 flex items-center justify-center gap-1">
                  <button
                    onClick={() => goToPage(column.status, currentPage - 1)}
                    disabled={currentPage === 1 || isPageLoading}
                    className="cursor-pointer rounded p-1 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-secondary disabled:opacity-30"
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={13} />
                  </button>

                  {pageNumbers(currentPage, totalPages).map((p, i) =>
                    p === "ellipsis" ? (
                      <span key={`ellipsis-${i}`} className="px-0.5 text-[10px] text-fg-muted">
                        …
                      </span>
                    ) : (
                      <button
                        key={p}
                        onClick={() => goToPage(column.status, p)}
                        disabled={isPageLoading}
                        className={`min-w-[22px] cursor-pointer rounded px-1 py-0.5 text-[11px] font-medium transition-colors ${
                          p === currentPage
                            ? "bg-accent/15 text-accent"
                            : "text-fg-muted hover:bg-bg-secondary hover:text-fg-secondary"
                        } disabled:opacity-50`}
                      >
                        {p}
                      </button>
                    ),
                  )}

                  <button
                    onClick={() => goToPage(column.status, currentPage + 1)}
                    disabled={currentPage === totalPages || isPageLoading}
                    className="cursor-pointer rounded p-1 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-secondary disabled:opacity-30"
                    aria-label="Next page"
                  >
                    <ChevronRight size={13} />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {selectedTasks.length > 0 && (
        <TaskSelectionBar tasks={selectedTasks} buildActions={buildActionsForTasks} onClear={clearSelection} />
      )}
    </DragDropContext>
  );
}
