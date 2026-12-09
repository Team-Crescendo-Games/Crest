"use client";

import {
  DragDropContext,
  Draggable,
  Droppable,
  type DragStart,
  type DropResult,
} from "@hello-pangea/dnd";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { ArrowUpRight, ChevronRight, UserRound } from "lucide-react";
import { updateTaskStatus } from "@/lib/actions/task";
import { STATUS_COLORS, STATUS_LABELS, TASK_STATUSES } from "@/lib/task-enums";
import type { TaskCardData } from "@/lib/types/task";
import { UserAvatar } from "@/components/common/user-avatar";
import { CreateTaskForm } from "@/components/tasks/create-task-form";
import { TaskCard } from "@/components/tasks/task-card";
import type { TaskActionBuilder } from "@/components/tasks/task-context-menu";
import { TaskSelectionBar } from "@/components/tasks/task-selection-bar";
import { useTaskCardActions } from "@/components/tasks/use-task-card-actions";

export const UNASSIGNED_LANE_ID = "unassigned";

interface Lane {
  id: string;
  memberId?: string;
  name: string;
  image?: string | null;
  isCurrentUser?: boolean;
}

interface Member {
  id: string;
  name: string | null;
  email?: string | null;
  image?: string | null;
}

export function TeamBoard({
  lanes,
  tasks,
  workspaceId,
  canCreate,
  boards,
  sprints,
  members,
  tags,
  isShowingAllCompleted,
  completedToggleHref,
}: {
  lanes: Lane[];
  tasks: TaskCardData[];
  workspaceId: string;
  canCreate: boolean;
  boards: { id: string; name: string }[];
  sprints: { id: string; title: string }[];
  members: Member[];
  tags: { id: string; name: string; color: string | null }[];
  isShowingAllCompleted: boolean;
  completedToggleHref: string;
}) {
  const [isPending, startTransition] = useTransition();
  const [localTasks, setLocalTasks] = useState(tasks);
  const [syncedTasks, setSyncedTasks] = useState(tasks);
  if (tasks !== syncedTasks) {
    setSyncedTasks(tasks);
    setLocalTasks(tasks);
  }

  const [collapsedLaneIds, setCollapsedLaneIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [draggingLaneId, setDraggingLaneId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const boardRef = useRef<HTMLDivElement>(null);

  const { cells, laneCounts, statusCounts } = useMemo(() => {
    const visibleLaneIds = new Set(lanes.map((lane) => lane.id));
    const cells = new Map<string, TaskCardData[]>();
    const laneCounts: Record<string, number> = {};
    const statusCounts: Record<string, number> = {};
    for (const task of localTasks) {
      const laneIds =
        task.assignees.length > 0
          ? task.assignees.map((a) => a.id)
          : [UNASSIGNED_LANE_ID];
      let isVisible = false;
      for (const laneId of laneIds) {
        if (!visibleLaneIds.has(laneId)) continue;
        isVisible = true;
        const key = `${laneId}:${task.status}`;
        cells.set(key, [...(cells.get(key) ?? []), task]);
        laneCounts[laneId] = (laneCounts[laneId] ?? 0) + 1;
      }
      if (isVisible)
        statusCounts[task.status] = (statusCounts[task.status] ?? 0) + 1;
    }
    return { cells, laneCounts, statusCounts };
  }, [localTasks, lanes]);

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
      const isOwnCard =
        boardRef.current?.contains(target) &&
        target.closest("[data-task-card]");
      if (
        !isOwnCard &&
        !target.closest("[data-task-context-menu], [data-task-selection-bar]")
      )
        clearSelection();
    };
    document.addEventListener("keydown", clearOnEscape);
    document.addEventListener("pointerdown", clearOnOutsidePointer);
    return () => {
      document.removeEventListener("keydown", clearOnEscape);
      document.removeEventListener("pointerdown", clearOnOutsidePointer);
    };
  }, [selectedIds.size, clearSelection]);

  const updateLocalTask = useCallback(
    (taskId: string, patch: Partial<TaskCardData>) =>
      setLocalTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)),
      ),
    [],
  );

  const removeLocalTask = useCallback((taskId: string) => {
    setLocalTasks((prev) => prev.filter((t) => t.id !== taskId));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      return next.delete(taskId) ? next : prev;
    });
  }, []);

  const buildActionsForTasks = useTaskCardActions({
    workspaceId,
    members,
    tags,
    boards,
    onTaskChange: updateLocalTask,
    onTaskRemove: removeLocalTask,
  });

  const selectedTasks = useMemo(
    () => localTasks.filter((t) => selectedIds.has(t.id)),
    [localTasks, selectedIds],
  );

  const buildTaskActions: TaskActionBuilder = useCallback(
    (task) =>
      buildActionsForTasks(selectedIds.has(task.id) ? selectedTasks : [task]),
    [buildActionsForTasks, selectedIds, selectedTasks],
  );

  function toggleLane(laneId: string) {
    setCollapsedLaneIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(laneId)) next.add(laneId);
      return next;
    });
  }

  function startDrag(start: DragStart) {
    setDraggingLaneId(start.source.droppableId.split(":")[0]);
  }

  function endDrag(result: DropResult) {
    setDraggingLaneId(null);
    if (!result.destination) return;
    const newStatus = result.destination.droppableId.split(":")[1];
    const taskId = result.draggableId.split(":")[1];
    if (result.source.droppableId === result.destination.droppableId) return;

    updateLocalTask(taskId, { status: newStatus });
    startTransition(async () => {
      const formData = new FormData();
      formData.set("taskId", taskId);
      formData.set("status", newStatus);
      formData.set("workspaceId", workspaceId);
      await updateTaskStatus(null, formData);
    });
  }

  return (
    <DragDropContext onDragStart={startDrag} onDragEnd={endDrag}>
      <div ref={boardRef} className={isPending ? "opacity-70" : ""}>
        <div className="sticky top-0 z-20 -mx-2 mb-1 grid grid-cols-4 gap-3 bg-bg-primary px-2 py-2">
          {TASK_STATUSES.map((status) => (
            <div key={status} className="flex items-center gap-2 px-2 py-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: STATUS_COLORS[status] }}
              />
              <h3 className="text-xs font-medium text-fg-primary">
                {STATUS_LABELS[status]}
              </h3>
              <span className="text-[11px] text-fg-muted">
                {statusCounts[status] ?? 0}
              </span>
              {status === "COMPLETED" && (
                <span className="text-[11px] text-fg-muted/70">
                  {isShowingAllCompleted ? "All time" : "Past week"}
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="space-y-2">
          {lanes.map((lane) => {
            const count = laneCounts[lane.id] ?? 0;
            const isExpanded = count > 0 && !collapsedLaneIds.has(lane.id);

            return (
              <section key={lane.id}>
                <div className="group flex items-center gap-2 rounded-md bg-bg-secondary/60 px-2 py-1.5">
                  <button
                    type="button"
                    onClick={() => toggleLane(lane.id)}
                    disabled={count === 0}
                    className="flex flex-1 cursor-pointer items-center gap-2 text-left disabled:cursor-default"
                  >
                    <ChevronRight
                      size={12}
                      className={`text-fg-muted transition-transform ${isExpanded ? "rotate-90" : ""} ${
                        count === 0 ? "opacity-0" : ""
                      }`}
                    />
                    {lane.id === UNASSIGNED_LANE_ID ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-fg-muted/50 text-fg-muted">
                        <UserRound size={11} />
                      </span>
                    ) : (
                      <UserAvatar
                        name={lane.name}
                        image={lane.image}
                        size={20}
                      />
                    )}
                    <span className="text-xs font-medium text-fg-primary">
                      {lane.name}
                    </span>
                    {lane.isCurrentUser && (
                      <span className="text-[11px] text-fg-muted">(you)</span>
                    )}
                    <span className="text-[11px] text-fg-muted">{count}</span>
                  </button>
                  {lane.memberId && (
                    <Link
                      href={`/w/${workspaceId}/team/${lane.memberId}`}
                      aria-label={`Open ${lane.name}`}
                      className="rounded p-1 text-fg-muted opacity-0 transition-opacity hover:bg-bg-secondary hover:text-fg-primary group-hover:opacity-100"
                    >
                      <ArrowUpRight size={13} />
                    </Link>
                  )}
                  {canCreate && (
                    <CreateTaskForm
                      workspaceId={workspaceId}
                      boards={boards}
                      assigneeId={
                        lane.id === UNASSIGNED_LANE_ID ? undefined : lane.id
                      }
                      sprints={sprints}
                      members={members}
                      tags={tags}
                      compact
                    />
                  )}
                </div>

                {isExpanded && (
                  <div className="mt-2 grid grid-cols-4 gap-3">
                    {TASK_STATUSES.map((status) => {
                      const cellTasks = cells.get(`${lane.id}:${status}`) ?? [];
                      return (
                        <div
                          key={status}
                          className="flex min-w-0 flex-col gap-1"
                        >
                          <Droppable
                            droppableId={`${lane.id}:${status}`}
                            isDropDisabled={
                              draggingLaneId !== null &&
                              draggingLaneId !== lane.id
                            }
                          >
                            {(provided, snapshot) => (
                              <div
                                ref={provided.innerRef}
                                {...provided.droppableProps}
                                className={`max-h-[36rem] min-h-[60px] space-y-2 overflow-y-auto rounded-md p-1 transition-colors ${
                                  snapshot.isDraggingOver
                                    ? "bg-accent/5 ring-1 ring-accent/20"
                                    : ""
                                }`}
                                style={
                                  snapshot.isDraggingOver
                                    ? undefined
                                    : {
                                        backgroundColor:
                                          STATUS_COLORS[status] + "08",
                                      }
                                }
                              >
                                {cellTasks.map((task, index) => (
                                  <Draggable
                                    key={task.id}
                                    draggableId={`${lane.id}:${task.id}`}
                                    index={index}
                                  >
                                    {(provided, snapshot) => (
                                      <div
                                        ref={provided.innerRef}
                                        {...provided.draggableProps}
                                        {...provided.dragHandleProps}
                                        className={
                                          snapshot.isDragging
                                            ? "opacity-90"
                                            : ""
                                        }
                                      >
                                        <TaskCard
                                          task={task}
                                          variant="detailed"
                                          workspaceId={workspaceId}
                                          buildActions={buildTaskActions}
                                          isSelected={selectedIds.has(task.id)}
                                          onSelectToggle={toggleSelected}
                                          className={
                                            snapshot.isDragging
                                              ? "border-accent/40 shadow-lg shadow-accent/10"
                                              : ""
                                          }
                                        />
                                      </div>
                                    )}
                                  </Draggable>
                                ))}
                                {provided.placeholder}
                              </div>
                            )}
                          </Droppable>
                          {status === "COMPLETED" && (
                            <Link
                              href={completedToggleHref}
                              scroll={false}
                              className="self-center rounded px-2 py-1 text-[11px] text-fg-muted transition-colors hover:bg-bg-secondary hover:text-accent"
                            >
                              {isShowingAllCompleted
                                ? "Show only past week"
                                : "Show all completed"}
                            </Link>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
      {selectedTasks.length > 0 && (
        <TaskSelectionBar
          tasks={selectedTasks}
          buildActions={buildActionsForTasks}
          onClear={clearSelection}
        />
      )}
    </DragDropContext>
  );
}
