"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  CornerLeftUp,
  LayoutList,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Paperclip,
  Plus,
  Search,
  SignalHigh,
  Tag,
  Timer,
  Triangle,
  UserRound,
  X,
} from "lucide-react";
import { createTask, searchWorkspaceTasks } from "@/lib/actions/task";
import { uploadTaskAttachment } from "@/lib/upload-task-attachment";
import { UserAvatar } from "@/components/common/user-avatar";
import {
  TASK_STATUSES,
  STATUS_LABELS,
  STATUS_COLORS,
  TASK_PRIORITIES,
  PRIORITY_LABELS,
  PRIORITY_COLORS,
} from "@/lib/task-enums";
import type { TaskStatus, TaskPriority } from "@/prisma/generated/prisma/enums";

const ESTIMATE_OPTIONS = [1, 2, 3, 5, 8, 13];

interface BoardOption {
  id: string;
  name: string;
}

interface SprintOption {
  id: string;
  title: string;
}

interface MemberOption {
  id: string;
  name: string | null;
  email?: string | null;
  image?: string | null;
}

interface TagOption {
  id: string;
  name: string;
  color: string | null;
}

interface RelatedTask {
  id: string;
  title: string;
}

type TaskSearchResult = Awaited<ReturnType<typeof searchWorkspaceTasks>>[number];

export interface TaskDefaults {
  title?: string;
  description?: string;
  status?: string;
  priority?: string;
  dueDate?: string;
  points?: number | null;
  assigneeIds?: string[];
  tagIds?: string[];
  sprintId?: string;
  boardId?: string;
}

export function CreateTaskForm({
  workspaceId,
  boardId,
  boards,
  defaultStatus = "NOT_STARTED",
  assigneeId,
  sprintId,
  sprints,
  members,
  tags,
  compact = false,
}: {
  workspaceId: string;
  boardId?: string;
  boards?: BoardOption[];
  defaultStatus?: string;
  assigneeId?: string;
  sprintId?: string;
  sprints?: SprintOption[];
  members?: MemberOption[];
  tags?: TagOption[];
  compact?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const router = useRouter();

  if (!boardId && !boards?.length) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`flex items-center gap-1 rounded-md border border-border bg-bg-secondary text-fg-secondary transition-colors hover:border-accent/40 hover:text-accent cursor-pointer ${
          compact ? "px-2 py-1 text-[11px]" : "px-3 py-2 text-xs"
        }`}
      >
        <Plus size={compact ? 10 : 12} />
        {compact ? "Add" : "Add Task"}
      </button>
      {isOpen && (
        <TaskFormModal
          workspaceId={workspaceId}
          boardId={boardId}
          boards={boards}
          defaults={{ status: defaultStatus, assigneeIds: assigneeId ? [assigneeId] : [], sprintId }}
          sprints={sprints}
          members={members}
          tags={tags}
          mode="create"
          onClose={() => setIsOpen(false)}
          onCreated={() => {
            setIsOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

export function CreateTaskFormModal({
  workspaceId,
  boardId,
  boards,
  defaults,
  sprints,
  members,
  tags,
  title,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  boardId?: string;
  boards?: BoardOption[];
  defaults?: TaskDefaults;
  sprints?: SprintOption[];
  members?: MemberOption[];
  tags?: TagOption[];
  title?: string;
  onClose: () => void;
  onCreated?: (newTaskId: string) => void;
}) {
  return (
    <TaskFormModal
      workspaceId={workspaceId}
      boardId={boardId}
      boards={boards}
      defaults={defaults ?? {}}
      sprints={sprints}
      members={members}
      tags={tags}
      mode="create"
      titleOverride={title}
      onClose={onClose}
      onCreated={(newTaskId) => onCreated?.(newTaskId)}
    />
  );
}

export function DuplicateTaskFormModal({
  workspaceId,
  boardId,
  defaults,
  sprints,
  members,
  tags,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  boardId: string;
  defaults: TaskDefaults;
  sprints?: SprintOption[];
  members?: MemberOption[];
  tags?: TagOption[];
  onClose: () => void;
  onCreated?: (newTaskId: string) => void;
}) {
  const router = useRouter();

  return (
    <TaskFormModal
      workspaceId={workspaceId}
      boardId={boardId}
      defaults={defaults}
      sprints={sprints}
      members={members}
      tags={tags}
      mode="duplicate"
      onClose={onClose}
      onCreated={(newTaskId) =>
        onCreated ? onCreated(newTaskId) : router.push(`/w/${workspaceId}/b/${boardId}/t/${newTaskId}`)
      }
    />
  );
}

export function TaskFormModal({
  workspaceId,
  boardId,
  boards,
  defaults,
  sprints,
  members,
  tags,
  mode,
  titleOverride,
  headerSlot,
  loadingExtras = false,
  resetKey,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  boardId?: string;
  boards?: BoardOption[];
  defaults: TaskDefaults;
  sprints?: SprintOption[];
  members?: MemberOption[];
  tags?: TagOption[];
  mode: "create" | "duplicate";
  titleOverride?: string;
  /** Rendered first in the header breadcrumb (e.g. the dashboard's workspace picker). */
  headerSlot?: React.ReactNode;
  /** When true, workspace-specific fields (sprint/assignees/tags) show a loading placeholder. */
  loadingExtras?: boolean;
  /**
   * When this value changes, the board/assignee/tag/sprint selections re-sync to the props
   * without remounting the form and discarding a half-typed title.
   */
  resetKey?: string;
  onClose: () => void;
  onCreated: (newTaskId: string) => void;
}) {
  const [title, setTitle] = useState(defaults.title ?? "");
  const [description, setDescription] = useState(defaults.description ?? "");
  const [status, setStatus] = useState<TaskStatus>((defaults.status as TaskStatus) ?? "NOT_STARTED");
  const [priority, setPriority] = useState<TaskPriority>((defaults.priority as TaskPriority) ?? "NONE");
  const [points, setPoints] = useState<number | null>(defaults.points ?? null);
  const [dueDate, setDueDate] = useState(defaults.dueDate ?? "");
  const [selectedBoardId, setSelectedBoardId] = useState(boardId ?? defaults.boardId ?? boards?.[0]?.id ?? "");
  const [selectedAssignees, setSelectedAssignees] = useState<string[]>(defaults.assigneeIds ?? []);
  const [selectedTags, setSelectedTags] = useState<string[]>(defaults.tagIds ?? []);
  const [selectedSprint, setSelectedSprint] = useState(defaults.sprintId ?? "");
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [tagQuery, setTagQuery] = useState("");
  const [parentTask, setParentTask] = useState<RelatedTask | null>(null);
  const [childTasks, setChildTasks] = useState<RelatedTask[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [moreView, setMoreView] = useState<"menu" | "dueDate" | "parent" | "children">("menu");
  const [taskQuery, setTaskQuery] = useState("");
  const [taskResults, setTaskResults] = useState<TaskSearchResult[]>([]);
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (resetKey !== undefined && resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setSelectedBoardId(boardId ?? defaults.boardId ?? boards?.[0]?.id ?? "");
    setSelectedAssignees(defaults.assigneeIds ?? []);
    setSelectedTags(defaults.tagIds ?? []);
    setSelectedSprint(defaults.sprintId ?? "");
    setParentTask(null);
    setChildTasks([]);
  }

  const [state, action, isPending] = useActionState(async (prev: unknown, formData: FormData) => {
    const result = await createTask(prev, formData);
    if (!result?.success || !result.newTaskId) return result;

    const failedFiles: File[] = [];
    for (const file of files) {
      await uploadTaskAttachment(result.newTaskId, file).catch(() => failedFiles.push(file));
    }
    if (failedFiles.length === 0) {
      onCreated(result.newTaskId);
      return result;
    }
    setCreatedTaskId(result.newTaskId);
    setFiles(failedFiles);
    return { error: `Task created, but ${failedFiles.map((f) => f.name).join(", ")} failed to upload.` };
  }, null);

  useEffect(() => {
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const hasNoBoards = !boardId && boards?.length === 0 && !loadingExtras;
  const canSubmit = !isPending && !createdTaskId && !loadingExtras && !!selectedBoardId && title.trim().length > 0;
  const assignees = (members ?? []).filter((m) => selectedAssignees.includes(m.id));
  const chosenTags = (tags ?? []).filter((t) => selectedTags.includes(t.id));
  const sprint = sprints?.find((s) => s.id === selectedSprint);
  const matchingMembers = (members ?? []).filter((m) =>
    `${m.name ?? ""} ${m.email ?? ""}`.toLowerCase().includes(assigneeQuery.toLowerCase()),
  );
  const matchingTags = (tags ?? []).filter((t) => t.name.toLowerCase().includes(tagQuery.toLowerCase()));

  function toggleId(ids: string[], id: string) {
    return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  }

  function searchTasks(query: string) {
    setTaskQuery(query);
    clearTimeout(searchTimerRef.current);
    if (!query.trim()) return setTaskResults([]);
    searchTimerRef.current = setTimeout(async () => {
      setTaskResults(await searchWorkspaceTasks(workspaceId, query));
    }, 200);
  }

  function openMoreView(view: typeof moreView) {
    setMoreView(view);
    setTaskQuery("");
    setTaskResults([]);
  }

  const linkableTasks = taskResults.filter(
    (t) =>
      t.id !== parentTask?.id &&
      !childTasks.some((c) => c.id === t.id) &&
      (moreView !== "children" || !t.parentTaskId),
  );

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) return;
          const formData = new FormData(e.currentTarget);
          startTransition(() => action(formData));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }
        }}
        className={`w-full rounded-md border border-border bg-bg-elevated shadow-2xl shadow-black/30 transition-[max-width] duration-200 ${
          isExpanded ? "max-w-4xl" : "max-w-2xl"
        }`}
      >
        <input type="hidden" name="workspaceId" value={workspaceId} />
        <input type="hidden" name="boardId" value={selectedBoardId} />
        <input type="hidden" name="status" value={status} />
        <input type="hidden" name="priority" value={priority} />
        <input type="hidden" name="dueDate" value={dueDate} />
        {points != null && <input type="hidden" name="points" value={points} />}
        {selectedSprint && <input type="hidden" name="sprintId" value={selectedSprint} />}
        {selectedAssignees.map((id) => (
          <input key={id} type="hidden" name="assigneeIds" value={id} />
        ))}
        {selectedTags.map((id) => (
          <input key={id} type="hidden" name="tagIds" value={id} />
        ))}
        {parentTask && <input type="hidden" name="parentTaskId" value={parentTask.id} />}
        {childTasks.map((c) => (
          <input key={c.id} type="hidden" name="subtaskIds" value={c.id} />
        ))}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            setFiles((prev) => [...prev, ...picked]);
            e.target.value = "";
          }}
        />

        <div className="flex items-center gap-1.5 px-4 pt-4">
          {headerSlot}
          {headerSlot && <ChevronRight size={12} className="text-fg-muted" />}
          {boards && boards.length > 0 && (
            <>
              <PropertyPill
                icon={<LayoutList size={12} className="text-accent" />}
                label={boards.find((b) => b.id === selectedBoardId)?.name ?? "Board"}
                isSet
              >
                {(close) =>
                  boards.map((b) => (
                    <MenuOption
                      key={b.id}
                      isSelected={b.id === selectedBoardId}
                      onSelect={() => {
                        setSelectedBoardId(b.id);
                        close();
                      }}
                    >
                      {b.name}
                    </MenuOption>
                  ))
                }
              </PropertyPill>
              <ChevronRight size={12} className="text-fg-muted" />
            </>
          )}
          <span className="text-[11px] text-fg-secondary">
            {titleOverride ?? (mode === "duplicate" ? "Duplicate task" : "New task")}
          </span>
          <div className="ml-auto flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              aria-label={isExpanded ? "Collapse" : "Expand"}
              className="cursor-pointer rounded-md p-1.5 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-primary"
            >
              {isExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="cursor-pointer rounded-md p-1.5 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-primary"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <input
          name="title"
          type="text"
          autoFocus
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Task title"
          className="mt-3 block w-full bg-transparent px-5 text-lg font-medium text-fg-primary placeholder-fg-muted/60 outline-none"
        />
        <textarea
          name="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Add description…"
          rows={isExpanded ? 14 : 4}
          className="mt-2 block w-full resize-none bg-transparent px-5 text-sm text-fg-secondary placeholder-fg-muted/60 outline-none"
        />

        {(parentTask || childTasks.length > 0 || files.length > 0) && (
          <div className="flex flex-wrap gap-1.5 px-5 pt-2">
            {parentTask && (
              <RemovableChip icon={<CornerLeftUp size={11} />} onRemove={() => setParentTask(null)}>
                <span className="text-fg-muted">Parent:</span> {parentTask.title}
              </RemovableChip>
            )}
            {childTasks.map((c) => (
              <RemovableChip
                key={c.id}
                icon={<CornerDownRight size={11} />}
                onRemove={() => setChildTasks((prev) => prev.filter((x) => x.id !== c.id))}
              >
                <span className="text-fg-muted">Child:</span> {c.title}
              </RemovableChip>
            ))}
            {files.map((file, index) => (
              <RemovableChip
                key={`${file.name}-${index}`}
                icon={<Paperclip size={11} />}
                onRemove={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
              >
                {file.name}
              </RemovableChip>
            ))}
          </div>
        )}

        {state?.error && <p className="px-5 pt-2 text-[11px] text-accent-emphasis">{state.error}</p>}
        {hasNoBoards && (
          <p className="px-5 pt-1 text-[11px] text-fg-muted">No boards in this workspace. Create a board first.</p>
        )}

        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-4 pt-3">
          <PropertyPill
            icon={<span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[status] }} />}
            label={STATUS_LABELS[status]}
            isSet
          >
            {(close) =>
              TASK_STATUSES.map((s) => (
                <MenuOption
                  key={s}
                  isSelected={s === status}
                  onSelect={() => {
                    setStatus(s);
                    close();
                  }}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[s] }} />
                  {STATUS_LABELS[s]}
                </MenuOption>
              ))
            }
          </PropertyPill>

          <PropertyPill
            icon={<SignalHigh size={12} style={{ color: priority === "NONE" ? undefined : PRIORITY_COLORS[priority] }} />}
            label={priority === "NONE" ? "Priority" : PRIORITY_LABELS[priority]}
            isSet={priority !== "NONE"}
          >
            {(close) =>
              TASK_PRIORITIES.map((p) => (
                <MenuOption
                  key={p}
                  isSelected={p === priority}
                  onSelect={() => {
                    setPriority(p);
                    close();
                  }}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: PRIORITY_COLORS[p] }} />
                  {p === "NONE" ? "No priority" : PRIORITY_LABELS[p]}
                </MenuOption>
              ))
            }
          </PropertyPill>

          {loadingExtras ? (
            <span className="animate-pulse px-2 text-[11px] text-fg-muted">Loading workspace…</span>
          ) : (
            <>
              {members && members.length > 0 && (
                <PropertyPill
                  icon={
                    assignees.length > 0 ? (
                      <span className="flex -space-x-1">
                        {assignees.slice(0, 3).map((m) => (
                          <UserAvatar key={m.id} name={m.name} image={m.image} size={16} className="ring-1 ring-bg-elevated" />
                        ))}
                      </span>
                    ) : (
                      <UserRound size={12} />
                    )
                  }
                  label={
                    assignees.length === 0
                      ? "Assignee"
                      : assignees.length === 1
                        ? (assignees[0].name ?? assignees[0].email ?? "Unknown")
                        : `${assignees.length} assignees`
                  }
                  isSet={assignees.length > 0}
                  menuClassName="w-60"
                >
                  {() => (
                    <>
                      <MenuSearch value={assigneeQuery} onChange={setAssigneeQuery} placeholder="Assign to…" />
                      {matchingMembers.map((m) => (
                        <MenuOption
                          key={m.id}
                          isSelected={selectedAssignees.includes(m.id)}
                          onSelect={() => setSelectedAssignees((prev) => toggleId(prev, m.id))}
                        >
                          <UserAvatar name={m.name} image={m.image} size={16} />
                          <span className="truncate">{m.name ?? m.email ?? "Unknown"}</span>
                        </MenuOption>
                      ))}
                      {matchingMembers.length === 0 && <MenuEmpty>No matching members</MenuEmpty>}
                    </>
                  )}
                </PropertyPill>
              )}

              {sprints && sprints.length > 0 && (
                <PropertyPill icon={<Timer size={12} />} label={sprint?.title ?? "Sprint"} isSet={!!sprint}>
                  {(close) => (
                    <>
                      <MenuOption
                        isSelected={!selectedSprint}
                        onSelect={() => {
                          setSelectedSprint("");
                          close();
                        }}
                      >
                        No sprint
                      </MenuOption>
                      {sprints.map((s) => (
                        <MenuOption
                          key={s.id}
                          isSelected={s.id === selectedSprint}
                          onSelect={() => {
                            setSelectedSprint(s.id);
                            close();
                          }}
                        >
                          {s.title}
                        </MenuOption>
                      ))}
                    </>
                  )}
                </PropertyPill>
              )}
            </>
          )}

          <PropertyPill
            icon={<Triangle size={11} />}
            label={points == null ? "Estimate" : `${points} pt${points === 1 ? "" : "s"}`}
            isSet={points != null}
            menuClassName="w-40"
          >
            {(close) => (
              <>
                <MenuOption
                  isSelected={points == null}
                  onSelect={() => {
                    setPoints(null);
                    close();
                  }}
                >
                  No estimate
                </MenuOption>
                {ESTIMATE_OPTIONS.map((n) => (
                  <MenuOption
                    key={n}
                    isSelected={points === n}
                    onSelect={() => {
                      setPoints(n);
                      close();
                    }}
                  >
                    {n} pt{n === 1 ? "" : "s"}
                  </MenuOption>
                ))}
                <input
                  type="number"
                  min={0}
                  placeholder="Custom…"
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    const value = parseInt(e.currentTarget.value, 10);
                    if (!Number.isNaN(value) && value >= 0) setPoints(value);
                    close();
                  }}
                  className="mt-1 w-full rounded-md border border-border bg-bg-primary px-2 py-1 text-xs text-fg-primary placeholder-fg-muted outline-none focus:border-accent"
                />
              </>
            )}
          </PropertyPill>

          {!loadingExtras && tags && tags.length > 0 && (
            <PropertyPill
              icon={
                chosenTags.length > 0 ? (
                  <span className="flex -space-x-0.5">
                    {chosenTags.slice(0, 3).map((t) => (
                      <span
                        key={t.id}
                        className="h-2 w-2 rounded-full ring-1 ring-bg-elevated"
                        style={{ backgroundColor: t.color ?? "#6B7280" }}
                      />
                    ))}
                  </span>
                ) : (
                  <Tag size={12} />
                )
              }
              label={
                chosenTags.length === 0
                  ? "Tags"
                  : chosenTags.length === 1
                    ? chosenTags[0].name
                    : `${chosenTags.length} tags`
              }
              isSet={chosenTags.length > 0}
              menuClassName="w-56"
            >
              {() => (
                <>
                  <MenuSearch value={tagQuery} onChange={setTagQuery} placeholder="Add tags…" />
                  {matchingTags.map((t) => (
                    <MenuOption
                      key={t.id}
                      isSelected={selectedTags.includes(t.id)}
                      onSelect={() => setSelectedTags((prev) => toggleId(prev, t.id))}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color ?? "#6B7280" }} />
                      <span className="truncate">{t.name}</span>
                    </MenuOption>
                  ))}
                  {matchingTags.length === 0 && <MenuEmpty>No matching tags</MenuEmpty>}
                </>
              )}
            </PropertyPill>
          )}

          {dueDate && (
            <PropertyPill
              icon={<Calendar size={12} />}
              label={new Date(`${dueDate}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
              isSet
              menuClassName="w-52"
            >
              {(close) => (
                <>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded border border-border bg-bg-primary px-2 py-1 text-xs text-fg-primary outline-none focus:border-accent"
                  />
                  <MenuOption
                    isSelected={false}
                    onSelect={() => {
                      setDueDate("");
                      close();
                    }}
                  >
                    <X size={11} className="text-fg-muted" />
                    Clear due date
                  </MenuOption>
                </>
              )}
            </PropertyPill>
          )}

          <PropertyPill
            icon={<MoreHorizontal size={13} />}
            isSet={false}
            menuClassName={moreView === "menu" ? "w-52" : "w-72"}
            onClose={() => openMoreView("menu")}
          >
            {(close) => {
              if (moreView === "menu") {
                return (
                  <>
                    {!dueDate && (
                      <MenuOption isSelected={false} onSelect={() => openMoreView("dueDate")}>
                        <Calendar size={12} className="text-fg-muted" />
                        Set due date
                      </MenuOption>
                    )}
                    <MenuOption
                      isSelected={false}
                      onSelect={() => {
                        fileInputRef.current?.click();
                        close();
                      }}
                    >
                      <Paperclip size={12} className="text-fg-muted" />
                      Attach files
                    </MenuOption>
                    <div className="my-1 border-t border-border" />
                    <MenuOption isSelected={false} onSelect={() => openMoreView("parent")}>
                      <CornerLeftUp size={12} className="text-fg-muted" />
                      {parentTask ? "Change parent task" : "Set parent task"}
                    </MenuOption>
                    <MenuOption isSelected={false} onSelect={() => openMoreView("children")}>
                      <CornerDownRight size={12} className="text-fg-muted" />
                      Add child tasks
                    </MenuOption>
                  </>
                );
              }

              const backButton = (
                <button
                  type="button"
                  onClick={() => openMoreView("menu")}
                  className="mb-1 flex cursor-pointer items-center gap-1 px-2 py-1 text-[11px] text-fg-muted transition-colors hover:text-fg-primary"
                >
                  <ChevronLeft size={11} />
                  {moreView === "dueDate" ? "Due date" : moreView === "parent" ? "Parent task" : "Child tasks"}
                </button>
              );

              if (moreView === "dueDate") {
                return (
                  <>
                    {backButton}
                    <input
                      type="date"
                      autoFocus
                      onChange={(e) => {
                        setDueDate(e.target.value);
                        close();
                      }}
                      className="w-full rounded border border-border bg-bg-primary px-2 py-1 text-xs text-fg-primary outline-none focus:border-accent"
                    />
                  </>
                );
              }

              return (
                <>
                  {backButton}
                  <MenuSearch value={taskQuery} onChange={searchTasks} placeholder="Search tasks…" />
                  {linkableTasks.map((t) => (
                    <MenuOption
                      key={t.id}
                      isSelected={false}
                      onSelect={() => {
                        if (moreView === "parent") {
                          setParentTask({ id: t.id, title: t.title });
                          close();
                        } else {
                          setChildTasks((prev) => [...prev, { id: t.id, title: t.title }]);
                        }
                      }}
                    >
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: STATUS_COLORS[t.status] }} />
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <span className="shrink-0 text-[10px] text-fg-muted">{t.board.name}</span>
                    </MenuOption>
                  ))}
                  {linkableTasks.length === 0 && (
                    <MenuEmpty>{taskQuery.trim() ? "No matching tasks" : "Type to search tasks in this workspace"}</MenuEmpty>
                  )}
                </>
              );
            }}
          </PropertyPill>
        </div>

        <div className="flex items-center gap-3 border-t border-border/60 px-4 py-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach files"
            className="cursor-pointer rounded border border-border/70 p-1.5 text-fg-muted transition-colors hover:border-fg-muted/40 hover:text-fg-primary"
          >
            <Paperclip size={13} />
          </button>
          <span className="mr-auto text-[10px] text-fg-muted">⌘↵ to create</span>
          {createdTaskId ? (
            <button
              type="button"
              onClick={() => onCreated(createdTaskId)}
              className="cursor-pointer rounded bg-accent px-3 py-1.5 text-xs font-medium text-bg-primary transition-colors hover:bg-accent-emphasis"
            >
              Done
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSubmit}
              className="cursor-pointer rounded bg-accent px-3 py-1.5 text-xs font-medium text-bg-primary transition-colors hover:bg-accent-emphasis disabled:cursor-default disabled:opacity-50"
            >
              {isPending ? "Creating…" : mode === "duplicate" ? "Create duplicate" : "Create task"}
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}

export function PropertyPill({
  icon,
  label,
  isSet,
  menuClassName = "w-48",
  onClose,
  children,
}: {
  icon: React.ReactNode;
  label?: React.ReactNode;
  isSet: boolean;
  menuClassName?: string;
  onClose?: () => void;
  children: (close: () => void) => React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const close = () => {
    setIsOpen(false);
    onClose?.();
  };

  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && isOpen) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        className={`flex h-7 max-w-56 cursor-pointer items-center gap-1.5 rounded border px-2 text-[11px] transition-colors ${
          isSet
            ? "border-border bg-bg-secondary text-fg-primary hover:border-fg-muted/40"
            : "border-border/70 text-fg-muted hover:border-fg-muted/40 hover:text-fg-secondary"
        }`}
      >
        {icon}
        {label && <span className="truncate">{label}</span>}
      </button>
      {isOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={close} />
          <div
            className={`absolute left-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-bg-elevated p-1 shadow-xl ${menuClassName}`}
          >
            {children(close)}
          </div>
        </>
      )}
    </div>
  );
}

export function MenuOption({
  isSelected,
  onSelect,
  children,
}: {
  isSelected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-fg-primary transition-colors hover:bg-bg-secondary"
    >
      {children}
      {isSelected && <Check size={12} className="ml-auto shrink-0 text-accent" />}
    </button>
  );
}

function MenuSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="mb-1 flex items-center gap-1.5 border-b border-border px-2 pb-1.5 pt-1">
      <Search size={11} className="shrink-0 text-fg-muted" />
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-xs text-fg-primary placeholder-fg-muted outline-none"
      />
    </div>
  );
}

function RemovableChip({
  icon,
  onRemove,
  children,
}: {
  icon: React.ReactNode;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    <span className="flex max-w-64 items-center gap-1.5 rounded border border-border bg-bg-secondary py-0.5 pl-2 pr-1 text-[11px] text-fg-primary">
      <span className="shrink-0 text-fg-muted">{icon}</span>
      <span className="truncate">{children}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove"
        className="shrink-0 cursor-pointer rounded p-0.5 text-fg-muted transition-colors hover:text-fg-primary"
      >
        <X size={10} />
      </button>
    </span>
  );
}

function MenuEmpty({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-1.5 text-[11px] text-fg-muted">{children}</p>;
}
