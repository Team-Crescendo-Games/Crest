"use client";

import { useState, useEffect, useRef, useCallback, lazy, Suspense } from "react";
import { useRouter } from "next/navigation";
import { getFlowGraphTasks } from "@/lib/actions/task";
import { TaskActions, FlowModeButton } from "./task-actions";
import { DeleteTaskButton } from "./delete-task-button";
import { DescriptionField } from "./description-field";
import { AssigneeEditor } from "./assignee-editor";
import { TagEditor } from "./tag-editor";
import { TaskBreadcrumb } from "./task-breadcrumb";
import { TaskEditSidebar } from "./task-edit-sidebar";
import type { TaskStatus, TaskPriority } from "@/prisma/generated/prisma/enums";
import type { TaskFormData } from "@/lib/types/task";

const FlowCanvas = lazy(() => import("@/components/workspace/flow-view").then((m) => ({ default: m.FlowCanvas })));

type TaskData = TaskFormData;

type TaskFields = {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string;
  points: string;
  boardId: string;
  assigneeIds: string[];
  tagIds: string[];
  sprintIds: string[];
};

function serializeFields(f: TaskFields) {
  return JSON.stringify([
    f.title.trim(),
    f.description.trim(),
    f.status,
    f.priority,
    f.dueDate,
    f.points,
    f.boardId,
    [...f.assigneeIds].sort(),
    [...f.tagIds].sort(),
    [...f.sprintIds].sort(),
  ]);
}

interface Props {
  task: TaskData;
  members: {
    id: string;
    name: string | null;
    email: string | null;
    image?: string | null;
  }[];
  tags: { id: string; name: string; color: string | null }[];
  boards: { id: string; name: string }[];
  sprints: { id: string; title: string }[];
  taskSprints: { id: string; title: string }[];
  workspaceId: string;
  boardId: string;
  boardName: string;
  authorId: string;
  authorName: string | null;
  authorImage: string | null;
  /** Maps userId → workspaceMemberId for profile links */
  memberIdMap: Record<string, string>;
  currentUserId: string;
  isInline?: boolean;
}

export function TaskEditForm({
  task,
  members,
  tags,
  boards,
  sprints,
  taskSprints,
  workspaceId,
  boardId,
  boardName,
  authorId,
  authorName,
  authorImage,
  memberIdMap,
  currentUserId,
  isInline = false,
}: Props) {
  const router = useRouter();

  // ── All form state ──
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [dueDate, setDueDate] = useState(task.dueDate);
  const [points, setPoints] = useState(task.points?.toString() ?? "");
  const [assigneeIds, setAssigneeIds] = useState<string[]>(task.assigneeIds);
  const [tagIds, setTagIds] = useState<string[]>(task.tagIds);
  const [selectedBoardId, setSelectedBoardId] = useState(task.boardId);
  const [sprintIds, setSprintIds] = useState<string[]>(task.sprintIds);
  const [flowOpen, setFlowOpen] = useState(false);
  const [flowTasks, setFlowTasks] = useState<Awaited<ReturnType<typeof getFlowGraphTasks>> | null>(null);
  const [flowLoading, setFlowLoading] = useState(false);
  const [flowRefetchKey, setFlowRefetchKey] = useState(0);

  // Fetch the dependency graph when flow mode is opened or refreshed
  useEffect(() => {
    if (!flowOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFlowTasks(null);
      return;
    }
    let cancelled = false;
    setFlowLoading(true);
    getFlowGraphTasks(task.id, workspaceId)
      .then((result) => {
        if (!cancelled) setFlowTasks(result);
      })
      .catch(() => {
        if (!cancelled) setFlowTasks(null);
      })
      .finally(() => {
        if (!cancelled) setFlowLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [flowOpen, task.id, workspaceId, flowRefetchKey]);

  const fields = {
    title,
    description,
    status,
    priority,
    dueDate,
    points,
    boardId: selectedBoardId,
    assigneeIds,
    tagIds,
    sprintIds,
  };
  const [saveError, setSaveError] = useState<string | null>(null);
  const latestFields = useRef(fields);
  const savedSnapshot = useRef(serializeFields({ ...task, description: task.description ?? "", points: task.points?.toString() ?? "" }));
  const isMounted = useRef(false);

  useEffect(() => {
    latestFields.current = fields;
  });

  const saveChanges = useCallback(
    ({ keepalive = false } = {}) => {
      const payload = { ...latestFields.current, title: latestFields.current.title.trim() || task.title };
      const snapshot = serializeFields(payload);
      const previousSnapshot = savedSnapshot.current;
      if (snapshot === previousSnapshot) return;
      savedSnapshot.current = snapshot;

      const formData = new FormData();
      formData.set("workspaceId", workspaceId);
      formData.set("title", payload.title);
      formData.set("description", payload.description);
      formData.set("status", payload.status);
      formData.set("priority", payload.priority);
      formData.set("dueDate", payload.dueDate);
      formData.set("points", payload.points);
      formData.set("boardId", payload.boardId);
      for (const id of payload.assigneeIds) formData.append("assigneeIds", id);
      for (const id of payload.tagIds) formData.append("tagIds", id);
      for (const id of payload.sprintIds) formData.append("sprintIds", id);

      fetch(`/api/tasks/${task.id}`, { method: "PATCH", body: formData, keepalive })
        .then(async (res) => {
          const result: { success?: boolean; error?: string; newBoardId?: string } | null = await res
            .json()
            .catch(() => null);
          if (!res.ok || !result?.success) throw new Error(result?.error ?? "Could not save changes");
          if (!isMounted.current) {
            router.refresh();
            return;
          }
          setSaveError(null);
          if (result.newBoardId && !isInline) {
            router.replace(`/w/${workspaceId}/b/${result.newBoardId}/t/${task.id}`);
          } else {
            router.refresh();
          }
        })
        .catch((err: Error) => {
          if (savedSnapshot.current === snapshot) savedSnapshot.current = previousSnapshot;
          if (isMounted.current) setSaveError(err.message);
          else console.error("Failed to save task", err);
        });
    },
    [router, task.id, task.title, workspaceId, isInline],
  );

  // Writes happen once, when the user leaves the view: closing the modal,
  // navigating elsewhere, switching tabs, or closing the page.
  useEffect(() => {
    isMounted.current = true;
    const saveOnHide = () => {
      if (document.visibilityState === "hidden") saveChanges({ keepalive: true });
    };
    const saveOnPageHide = () => saveChanges({ keepalive: true });
    document.addEventListener("visibilitychange", saveOnHide);
    window.addEventListener("pagehide", saveOnPageHide);
    return () => {
      document.removeEventListener("visibilitychange", saveOnHide);
      window.removeEventListener("pagehide", saveOnPageHide);
      isMounted.current = false;
      saveChanges();
    };
  }, [saveChanges]);

  return (
    <>
      <div className={`-mt-2.5 mb-4 flex items-center justify-between gap-3 ${isInline ? "" : "pr-8"}`}>
        <TaskBreadcrumb boardName={boardName} boardHref={`/w/${workspaceId}/b/${boardId}`} />
        <div className="flex items-center gap-2">
          <TaskActions
            taskId={task.id}
            workspaceId={workspaceId}
            boardId={boardId}
            source={{
              title: task.title,
              description: task.description,
              status: task.status,
              priority: task.priority,
              dueDate: task.dueDate,
              points: task.points,
              assigneeIds: task.assigneeIds,
              tagIds: task.tagIds,
              sprintIds: task.sprintIds,
            }}
            members={members}
            tags={tags}
            sprints={sprints}
          />

          <FlowModeButton active={flowOpen} onToggle={() => setFlowOpen((v) => !v)} />

          <DeleteTaskButton
            taskId={task.id}
            workspaceId={workspaceId}
            boardId={boardId}
            onDeleted={isInline ? () => router.refresh() : undefined}
          />
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_200px]">
        <div className="min-w-0 space-y-4">
          {saveError && <div className="alert-error">{saveError}</div>}

          <textarea
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onInput={(e) => {
              const el = e.currentTarget;
              el.style.height = "auto";
              el.style.height = `${el.scrollHeight}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            onBlur={() => {
              if (!title.trim()) setTitle(task.title);
            }}
            ref={(el) => {
              if (el) {
                el.style.height = "auto";
                el.style.height = `${el.scrollHeight}px`;
              }
            }}
            rows={1}
            placeholder="Task title"
            className="block w-full resize-none overflow-hidden bg-transparent font-mono text-xl font-semibold leading-snug text-fg-primary placeholder-fg-muted outline-none"
          />

          <DescriptionField value={description} onChange={setDescription} />

          <AssigneeEditor
            members={members}
            assigneeIds={assigneeIds}
            onChange={setAssigneeIds}
            workspaceId={workspaceId}
            memberIdMap={memberIdMap}
            currentUserId={currentUserId}
          />

          {tags.length > 0 && <TagEditor tags={tags} selectedTagIds={tagIds} onChange={setTagIds} />}
        </div>

        <TaskEditSidebar
          status={status}
          onStatusChange={setStatus}
          priority={priority}
          onPriorityChange={setPriority}
          dueDate={dueDate}
          onDueDateChange={setDueDate}
          points={points}
          onPointsChange={setPoints}
          authorId={authorId}
          authorName={authorName}
          authorImage={authorImage}
          memberIdMap={memberIdMap}
          workspaceId={workspaceId}
          selectedBoardId={selectedBoardId}
          onBoardChange={setSelectedBoardId}
          boards={boards}
          sprints={sprints}
          taskSprints={taskSprints}
          sprintIds={sprintIds}
          onSprintIdsChange={setSprintIds}
        />
      </div>

      {/* ── Flow mode: dependency graph ── */}
      {flowOpen && (
        <div className="mt-6">
          {flowLoading ? (
            <div className="flex items-center justify-center rounded-md border border-border bg-bg-primary py-16">
              <p className="font-mono text-sm text-fg-muted animate-pulse">Loading dependency graph…</p>
            </div>
          ) : flowTasks ? (
            <Suspense
              fallback={
                <div className="flex items-center justify-center rounded-md border border-border bg-bg-primary py-16">
                  <p className="font-mono text-sm text-fg-muted animate-pulse">Loading flow view…</p>
                </div>
              }
            >
              <FlowCanvas
                key={flowRefetchKey}
                tasks={flowTasks as Parameters<typeof FlowCanvas>[0]["tasks"]}
                rootId={task.id}
                workspaceId={workspaceId}
                boards={boards}
                sprints={sprints}
                members={members}
                tags={tags}
                onGraphChange={() => setFlowRefetchKey((k) => k + 1)}
              />
            </Suspense>
          ) : (
            <div className="flex items-center justify-center rounded-md border border-border bg-bg-primary py-16">
              <p className="font-mono text-sm text-fg-muted">Could not load dependency graph.</p>
            </div>
          )}
        </div>
      )}
    </>
  );
}
