"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  X,
} from "lucide-react";
import { UserAvatar } from "@/components/common/user-avatar";
import { DropdownPicker } from "@/components/tasks/dropdown-picker";
import { Linkify } from "@/components/tasks/comment-section";
import {
  createTask,
  getTaskComments,
  updateTaskTitle,
  updateTaskDescription,
  updateTaskStatus,
  updateTaskPriority,
  updateTaskDates,
  updateTaskPoints,
  updateTaskAssignees,
  updateTaskTags,
  updateTaskSprints,
} from "@/lib/actions/task";
import {
  STATUS_LABELS,
  STATUS_COLORS,
  PRIORITY_LABELS,
  PRIORITY_COLORS,
  TASK_STATUSES,
  TASK_PRIORITIES,
  PRIORITY_ORDER,
} from "@/lib/task-enums";
import type { TaskStatus, TaskPriority } from "@/prisma/generated/prisma/enums";

/* ─── Types ────────────────────────────────────────────────────────────── */

export interface SheetTask {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority: string;
  startDate?: Date | null;
  dueDate?: Date | null;
  points?: number | null;
  assignees: { id: string; name: string | null; image?: string | null }[];
  tags?: { id?: string; name: string; color: string | null }[];
  sprints?: { id: string; title: string }[];
  /** The task's board; needed when the list spans boards (sprint / workspace tasks). */
  boardId?: string;
  board?: { id: string; name: string };
  commentCount?: number;
}

type Member = { id: string; name: string | null; email?: string | null; image?: string | null };
type TagInfo = { id: string; name: string; color: string | null };
type SprintInfo = { id: string; title: string };
type BoardInfo = { id: string; name: string };

/** Editable values of a row, normalized to the shape the cells work with. */
interface RowValues {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  startDate: string; // "YYYY-MM-DD" or ""
  dueDate: string; // "YYYY-MM-DD" or ""
  points: number | null;
  assigneeIds: string[];
  tagIds: string[];
  sprintIds: string[];
}

type Field = keyof RowValues;
/** Sheet columns: the editable fields plus the read-only Board and Comments columns. */
type ColumnKey = Field | "board" | "comments";
type Overrides = Record<string, Partial<RowValues>>;
type ActionResult = { error?: string; success?: boolean } | undefined;

/* ─── Helpers ──────────────────────────────────────────────────────────── */

function toDateInput(d?: Date | string | null): string {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  return isNaN(date.getTime()) ? "" : date.toISOString().split("T")[0];
}

/* Dates are typed as text in the sheet: MM-DD-YYYY (a 2-digit year is accepted as 20YY). */
const DATE_TEXT_FORMAT = "MM-DD-YYYY";

/** "YYYY-MM-DD" → "MM-DD-YYYY". */
function formatDateText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[2]}-${m[3]}-${m[1]}` : "";
}

/** "MM-DD-YYYY" / "MM-DD-YY" (also "/" or "." separators) → "YYYY-MM-DD"; "" → ""; null if invalid. */
function parseDateText(text: string): string | null {
  const t = text.trim();
  if (!t) return "";
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Rejects out-of-range parts (month 13, Feb 30, …), which Date would roll over.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Shape typed text as MM-DD-YYYY: non-digits dropped, dashes inserted.
 * A separator typed after a single digit pads it, so "4/5/" becomes "04-05".
 */
function maskDateText(raw: string): string {
  const padded = raw.replace(/^(\d)[-/.]/, "0$1-").replace(/^(\d{2})[-/.]?(\d)[-/.]/, "$1-0$2-");
  const digits = padded.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
}

/** Single-line plain-text preview of a markdown description. */
function descriptionPreview(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links → text
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, "") // headings, quotes, list markers
    .replace(/[*_`~]+/g, "") // emphasis / code
    .replace(/\s+/g, " ")
    .trim();
}

function toRowValues(task: SheetTask): RowValues {
  return {
    title: task.title,
    // Form submission turns "\n" into "\r\n"; normalize so an unchanged
    // textarea (which always uses "\n") doesn't count as an edit.
    description: (task.description ?? "").replace(/\r\n?/g, "\n"),
    status: task.status as TaskStatus,
    priority: task.priority as TaskPriority,
    startDate: toDateInput(task.startDate),
    dueDate: toDateInput(task.dueDate),
    points: task.points ?? null,
    assigneeIds: task.assignees.map((a) => a.id),
    tagIds: (task.tags ?? []).flatMap((t) => (t.id ? [t.id] : [])),
    sprintIds: (task.sprints ?? []).map((s) => s.id),
  };
}

function sameValue(a: RowValues[Field], b: RowValues[Field]): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");
  }
  return a === b;
}

function pendingKey(taskId: string, field: Field) {
  return `${taskId}:${field}`;
}

/* ─── Sorting ──────────────────────────────────────────────────────────── */

type SortDir = "asc" | "desc";
interface SheetSort {
  key: ColumnKey;
  dir: SortDir;
}

interface NameLookups {
  user: (id: string) => string;
  tag: (id: string) => string;
  sprint: (id: string) => string;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Comparable value for a cell; null means "empty" and always sorts last. */
function sortValue(task: SheetTask, values: RowValues, key: ColumnKey, names: NameLookups): string | number | null {
  const joinNames = (ids: string[], lookup: (id: string) => string) =>
    ids.length ? ids.map(lookup).sort(collator.compare).join(", ") : null;

  switch (key) {
    case "board":
      return task.board?.name ?? null;
    case "title":
      return values.title;
    case "description":
      return descriptionPreview(values.description) || null;
    case "comments":
      return task.commentCount || null;
    case "status":
      return TASK_STATUSES.indexOf(values.status);
    case "priority":
      // Same convention as the board's Sort control: ascending = most urgent first.
      return PRIORITY_ORDER[values.priority];
    case "assigneeIds":
      return joinNames(values.assigneeIds, names.user);
    case "tagIds":
      return joinNames(values.tagIds, names.tag);
    case "sprintIds":
      return joinNames(values.sprintIds, names.sprint);
    case "startDate":
    case "dueDate":
      return values[key] || null;
    case "points":
      return values.points;
  }
}

function compareSortValues(a: string | number | null, b: string | number | null, dir: SortDir): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const cmp = typeof a === "number" && typeof b === "number" ? a - b : collator.compare(String(a), String(b));
  return dir === "asc" ? cmp : -cmp;
}

/** Send a single-field change to the matching server action. */
function saveField(taskId: string, workspaceId: string, field: Field, next: RowValues): Promise<ActionResult> {
  const fd = new FormData();
  fd.set("taskId", taskId);
  switch (field) {
    case "title":
      fd.set("title", next.title);
      return updateTaskTitle(null, fd);
    case "description":
      fd.set("description", next.description);
      return updateTaskDescription(null, fd);
    case "status":
      fd.set("workspaceId", workspaceId);
      fd.set("status", next.status);
      return updateTaskStatus(null, fd);
    case "priority":
      fd.set("workspaceId", workspaceId);
      fd.set("priority", next.priority);
      return updateTaskPriority(null, fd);
    case "startDate":
    case "dueDate":
      fd.set("startDate", next.startDate);
      fd.set("dueDate", next.dueDate);
      return updateTaskDates(null, fd);
    case "points":
      fd.set("points", next.points == null ? "" : String(next.points));
      return updateTaskPoints(null, fd);
    case "assigneeIds":
      for (const id of next.assigneeIds) fd.append("assigneeIds", id);
      return updateTaskAssignees(null, fd);
    case "tagIds":
      for (const id of next.tagIds) fd.append("tagIds", id);
      return updateTaskTags(null, fd);
    case "sprintIds":
      fd.set("workspaceId", workspaceId);
      for (const id of next.sprintIds) fd.append("sprintIds", id);
      return updateTaskSprints(null, fd);
  }
}

/* ─── Column layout ────────────────────────────────────────────────────── */

const COLUMNS = [
  { key: "title", label: "Title", width: 280 },
  { key: "board", label: "Board", width: 140 },
  { key: "description", label: "Description", width: 260 },
  { key: "status", label: "Status", width: 145 },
  { key: "priority", label: "Priority", width: 110 },
  { key: "assigneeIds", label: "Assignees", width: 170 },
  { key: "tagIds", label: "Tags", width: 190 },
  { key: "sprintIds", label: "Sprints", width: 160 },
  { key: "startDate", label: "Start", width: 100 },
  { key: "dueDate", label: "Due", width: 100 },
  { key: "points", label: "Pts", width: 70 },
  { key: "comments", label: "Comments", width: 100 },
] as const satisfies readonly { key: ColumnKey; label: string; width: number }[];

const INDEX_COL_WIDTH = 48;

/* ─── Row virtualization ───────────────────────────────────────────────── */
// Only rows in (or near) the scroll viewport are rendered; spacer rows stand
// in for the rest. Rendering every row (30k+ DOM nodes for ~650 tasks) made
// edits, scrolling and column resizing sluggish.

// Rows grow with their (wrapped) title, so heights vary: rendered rows are
// measured, and rows that haven't been rendered yet use an estimate.

/** Minimum row height in px (single-line cells are ≤ 30px + 1px bottom border). */
const MIN_ROW_HEIGHT = 32;
/** Extra rows rendered above/below the viewport. */
const OVERSCAN = 10;

/** Rough row height for a title wrapped in a column of the given width. */
function estimateRowHeight(title: string, titleColWidth: number): number {
  const AVG_CHAR_WIDTH = 6.4; // text-xs sans
  const charsPerLine = Math.max(1, Math.floor((titleColWidth - 16) / AVG_CHAR_WIDTH));
  const lines = Math.max(1, Math.ceil(title.length / charsPerLine));
  return Math.max(MIN_ROW_HEIGHT, 12 + lines * 16 + 1); // padding + lines + border
}

/** Index of the row containing y, given row tops (`offsets[n]` = total height). */
function rowAt(offsets: number[], y: number): number {
  let lo = 0;
  let hi = Math.max(0, offsets.length - 2);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/* ─── Column widths (resizable, remembered in localStorage) ────────────── */

const MIN_COL_WIDTH = 60;
const MAX_COL_WIDTH = 800;
const WIDTHS_STORAGE_KEY = "task-sheet-column-widths";

type ColumnWidths = Record<ColumnKey, number>;

const DEFAULT_WIDTHS = Object.fromEntries(COLUMNS.map((c) => [c.key, c.width])) as ColumnWidths;

/** Columns that need more than MIN_COL_WIDTH to show their editor. */
const COLUMN_MIN_WIDTHS: Partial<Record<ColumnKey, number>> = { startDate: 80, dueDate: 80 };

function minWidthOf(key: ColumnKey) {
  return COLUMN_MIN_WIDTHS[key] ?? MIN_COL_WIDTH;
}

function clampWidth(w: number, key: ColumnKey) {
  return Math.round(Math.min(MAX_COL_WIDTH, Math.max(minWidthOf(key), w)));
}

/** Saved widths (JSON from localStorage) merged over the defaults. */
function parseWidths(json: string | null): ColumnWidths {
  if (!json) return DEFAULT_WIDTHS;
  try {
    const saved = JSON.parse(json) as Record<string, unknown>;
    const widths = { ...DEFAULT_WIDTHS };
    for (const c of COLUMNS) {
      const w = saved[c.key];
      if (typeof w === "number" && Number.isFinite(w)) widths[c.key] = clampWidth(w, c.key);
    }
    return widths;
  } catch {
    return DEFAULT_WIDTHS;
  }
}

// We only read localStorage; nothing else needs to notify us of changes.
const subscribeNoop = () => () => {};
const readSavedWidths = () => localStorage.getItem(WIDTHS_STORAGE_KEY);
const noSavedWidths = () => null;

/** Shared classes for body cells. */
const tdClass = "border-b border-r border-border-subtle p-0 align-middle last:border-r-0";

/** Points are typed as digits only; 4 digits keeps them well inside the DB's integer range. */
const POINTS_MAX_DIGITS = 4;

const cellInputClass =
  "block w-full bg-transparent px-2 py-1.5 font-mono text-[11px] text-fg-primary outline-none placeholder:text-fg-muted/60 focus:bg-accent/5 focus:ring-1 focus:ring-inset focus:ring-accent disabled:cursor-default";

/* ─── Main component ───────────────────────────────────────────────────── */

export function TaskSheetView({
  tasks,
  workspaceId,
  boardId,
  canEdit,
  members = [],
  tags = [],
  sprints = [],
  showBoard = false,
  refreshAfterSave = false,
  canCreate = false,
  boards = [],
  sprintId,
  defaultAssigneeId,
}: {
  tasks: SheetTask[];
  workspaceId: string;
  /** Board all tasks belong to (board page); otherwise each task's own board is used. */
  boardId?: string;
  canEdit: boolean;
  members?: Member[];
  tags?: TagInfo[];
  sprints?: SprintInfo[];
  /** Show the read-only Board column (lists spanning several boards). */
  showBoard?: boolean;
  /**
   * Refresh the page after each save. Task actions only revalidate board
   * pages, so other pages (sprint, workspace tasks) need this to stay current.
   */
  refreshAfterSave?: boolean;
  /** Show the "new task" row at the top of the sheet. */
  canCreate?: boolean;
  /** Boards a new task can go on when there's no `boardId` (lists spanning boards). */
  boards?: BoardInfo[];
  /** Sprint new tasks are added to (sprint page). */
  sprintId?: string;
  /** Assignee preset on new tasks (e.g. the standup-focused member). */
  defaultAssigneeId?: string;
}) {
  const router = useRouter();
  const columns = showBoard ? COLUMNS : COLUMNS.filter((c) => c.key !== "board");
  // Rows keep a stable order while you edit, even if a change would move a
  // task under the current sort. New tasks go on top; deleted ones drop out.
  // Remount (via `key`) to re-apply the server order, e.g. on filter/sort change.
  const [order, setOrder] = useState<string[]>(() => tasks.map((t) => t.id));
  // Optimistic local values, layered over the server data until it catches up.
  const [overrides, setOverrides] = useState<Overrides>({});
  // In-flight save count per "taskId:field".
  const [pending, setPending] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [prevTasks, setPrevTasks] = useState(tasks);
  // Tasks created from the "new task" row that the server data doesn't include
  // yet (or never will, e.g. when they don't match the current filters).
  const [localTasks, setLocalTasks] = useState<SheetTask[]>([]);

  // Fresh server data arrived (e.g. after a save revalidated the page):
  // reconcile row order and drop overrides that are no longer in flight.
  if (tasks !== prevTasks) {
    setPrevTasks(tasks);
    const serverIds = new Set(tasks.map((t) => t.id));
    const stillLocal = localTasks.filter((t) => !serverIds.has(t.id));
    if (stillLocal.length !== localTasks.length) setLocalTasks(stillLocal);
    const ids = new Set([...serverIds, ...stillLocal.map((t) => t.id)]);
    const kept = order.filter((id) => ids.has(id));
    const keptSet = new Set(kept);
    const added = tasks.filter((t) => !keptSet.has(t.id)).map((t) => t.id);
    setOrder([...added, ...kept]);

    const nextOverrides: Overrides = {};
    for (const [taskId, fields] of Object.entries(overrides)) {
      if (!ids.has(taskId)) continue;
      const stillPending = Object.fromEntries(
        Object.entries(fields).filter(([field]) => pending[pendingKey(taskId, field as Field)] > 0),
      );
      if (Object.keys(stillPending).length > 0) nextOverrides[taskId] = stillPending;
    }
    setOverrides(nextOverrides);
  }

  // Server tasks plus locally created ones (server data wins once it has them).
  const allTasks = useMemo(() => {
    if (localTasks.length === 0) return tasks;
    const serverIds = new Set(tasks.map((t) => t.id));
    return [...localTasks.filter((t) => !serverIds.has(t.id)), ...tasks];
  }, [tasks, localTasks]);
  const taskById = useMemo(() => new Map(allTasks.map((t) => [t.id, t])), [allTasks]);

  const rows = useMemo(
    () =>
      order.flatMap((id) => {
        const task = taskById.get(id);
        if (!task) return [];
        return [{ task, values: { ...toRowValues(task), ...overrides[id] } as RowValues }];
      }),
    [order, taskById, overrides],
  );

  // Lookup tables for rendering chips. Include whatever the tasks themselves
  // reference so former members / inactive sprints still render by name.
  const userMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const t of tasks) for (const a of t.assignees) map.set(a.id, a);
    for (const m of members) map.set(m.id, m);
    return map;
  }, [tasks, members]);

  const tagMap = useMemo(() => {
    const map = new Map<string, TagInfo>();
    for (const t of tasks) for (const tag of t.tags ?? []) if (tag.id) map.set(tag.id, tag as TagInfo);
    for (const tag of tags) map.set(tag.id, tag);
    return map;
  }, [tasks, tags]);

  const sprintMap = useMemo(() => {
    const map = new Map<string, SprintInfo>();
    for (const t of tasks) for (const s of t.sprints ?? []) map.set(s.id, s);
    for (const s of sprints) map.set(s.id, s);
    return map;
  }, [tasks, sprints]);

  async function commit(task: SheetTask, current: RowValues, field: Field, value: RowValues[Field]) {
    if (sameValue(current[field], value)) return;
    const next = { ...current, [field]: value } as RowValues;
    const key = pendingKey(task.id, field);

    setError(null);
    setOverrides((prev) => ({ ...prev, [task.id]: { ...prev[task.id], [field]: value } }));
    setPending((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));

    let result: ActionResult;
    try {
      result = await saveField(task.id, workspaceId, field, next);
    } catch {
      result = { error: "Network error — change not saved" };
    }

    setPending((prev) => {
      const count = (prev[key] ?? 1) - 1;
      const updated = { ...prev };
      if (count > 0) updated[key] = count;
      else delete updated[key];
      return updated;
    });

    if (!result?.error && refreshAfterSave) router.refresh();

    if (result?.error) {
      setError(`“${current.title}”: ${result.error}`);
      // Roll back to the server value.
      setOverrides((prev) => {
        const fields = { ...prev[task.id] };
        delete fields[field];
        return { ...prev, [task.id]: fields };
      });
    }
  }

  /* ── New task row ── */
  const [newTitle, setNewTitle] = useState("");
  const [newBoardId, setNewBoardId] = useState(() => boards[0]?.id ?? "");
  const [creating, setCreating] = useState(0);
  const targetBoardId = boardId ?? (boards.some((b) => b.id === newBoardId) ? newBoardId : boards[0]?.id);
  const showCreateRow = canCreate && !!targetBoardId;

  async function createRow() {
    const title = newTitle.replace(/[\r\n]+/g, " ").trim();
    const board = targetBoardId;
    if (!title || !board) return;

    // Clear right away so several tasks can be typed in quick succession.
    setNewTitle("");
    setError(null);
    setCreating((c) => c + 1);

    const fd = new FormData();
    fd.set("boardId", board);
    fd.set("workspaceId", workspaceId);
    fd.set("title", title);
    if (sprintId) fd.set("sprintId", sprintId);
    if (defaultAssigneeId) fd.append("assigneeIds", defaultAssigneeId);

    let result: { error?: string; success?: boolean; newTaskId?: string } | undefined;
    try {
      result = await createTask(null, fd);
    } catch {
      result = { error: "Network error — task not created" };
    }
    setCreating((c) => c - 1);

    const id = result?.newTaskId;
    if (result?.error || !id) {
      setError(`“${title}”: ${result?.error ?? "Task not created"}`);
      // Give the title back so it can be retried (unless a new one was started).
      setNewTitle((prev) => prev || title);
      return;
    }

    // Show the new row right away, on top; the refresh brings in the server copy.
    const assignee = defaultAssigneeId ? userMap.get(defaultAssigneeId) : undefined;
    const sprint = sprintId ? sprintMap.get(sprintId) : undefined;
    setLocalTasks((prev) => [
      {
        id,
        title,
        description: null,
        status: "NOT_STARTED",
        priority: "NONE",
        points: null,
        assignees: assignee ? [{ id: assignee.id, name: assignee.name, image: assignee.image }] : [],
        tags: [],
        sprints: sprint ? [sprint] : [],
        boardId: board,
        board: boards.find((b) => b.id === board),
      },
      ...prev,
    ]);
    setOrder((prev) => (prev.includes(id) ? prev : [id, ...prev]));
    router.refresh();
  }

  // Header sorting: none → asc → desc → none. Sorting is applied when the
  // header is clicked (like a spreadsheet), so rows don't jump while editing.
  const [sort, setSort] = useState<SheetSort | null>(null);

  // Saved widths are read via useSyncExternalStore so the server render and
  // hydration both use the defaults (the server can't see localStorage);
  // the saved widths apply right after hydration.
  const savedWidthsJson = useSyncExternalStore(subscribeNoop, readSavedWidths, noSavedWidths);
  const savedWidths = useMemo(() => parseWidths(savedWidthsJson), [savedWidthsJson]);
  // Widths changed in this session; null until the first resize.
  const [resizedWidths, setResizedWidths] = useState<ColumnWidths | null>(null);
  const widths = resizedWidths ?? savedWidths;

  function resizeColumn(key: ColumnKey, width: number) {
    const next = { ...widths, [key]: clampWidth(width, key) };
    setResizedWidths(next);
    localStorage.setItem(WIDTHS_STORAGE_KEY, JSON.stringify(next));
  }

  function toggleSort(key: ColumnKey) {
    const next: SheetSort | null =
      sort?.key !== key ? { key, dir: "asc" } : sort.dir === "asc" ? { key, dir: "desc" } : null;
    setSort(next);

    // Ties (and "no sort") fall back to the server order, i.e. the board's Sort control.
    if (!next) {
      setOrder(allTasks.map((t) => t.id));
      return;
    }
    const serverIndex = new Map(allTasks.map((t, i) => [t.id, i]));
    const names: NameLookups = {
      user: (id) => userMap.get(id)?.name ?? "",
      tag: (id) => tagMap.get(id)?.name ?? "",
      sprint: (id) => sprintMap.get(id)?.title ?? "",
    };
    const sorted = rows
      .map((r) => ({ id: r.task.id, value: sortValue(r.task, r.values, next.key, names) }))
      .sort(
        (a, b) =>
          compareSortValues(a.value, b.value, next.dir) || serverIndex.get(a.id)! - serverIndex.get(b.id)!,
      );
    setOrder(sorted.map((r) => r.id));
  }

  // Scroll position / height of the sheet's scroll container.
  const [viewport, setViewport] = useState({ top: 0, height: 800 });

  // Track the viewport size (callback ref so it works whenever the container mounts).
  const observeViewport = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setViewport((prev) =>
        prev.top === el.scrollTop && prev.height === el.clientHeight
          ? prev
          : { top: el.scrollTop, height: el.clientHeight },
      ),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Measured row heights by task id, kept after rows scroll out of view.
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [rowObserver] = useState(() =>
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver((entries) =>
          setRowHeights((prev) => {
            let next = prev;
            for (const entry of entries) {
              const id = (entry.target as HTMLElement).dataset.rowId;
              const height = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
              if (!id || height <= 0 || prev[id] === height) continue;
              if (next === prev) next = { ...prev };
              next[id] = height;
            }
            return next;
          }),
        ),
  );
  useEffect(() => () => rowObserver?.disconnect(), [rowObserver]);

  // Heights measured at another Title width are stale: drop them, and re-observe
  // rendered rows (new callback identity) so they're measured again.
  const [measuredAtWidth, setMeasuredAtWidth] = useState(widths.title);
  if (measuredAtWidth !== widths.title) {
    setMeasuredAtWidth(widths.title);
    setRowHeights({});
  }
  const titleWidth = widths.title;
  const observeRow = useCallback(
    (el: HTMLTableRowElement | null) => {
      if (!el || !rowObserver || !titleWidth) return;
      rowObserver.observe(el);
      return () => rowObserver.unobserve(el);
    },
    [rowObserver, titleWidth],
  );

  // Top offset of every row (offsets[rows.length] = total height).
  const offsets = useMemo(() => {
    const out = new Array<number>(rows.length + 1);
    out[0] = 0;
    for (let i = 0; i < rows.length; i++) {
      const { task, values } = rows[i];
      out[i + 1] = out[i] + (rowHeights[task.id] ?? estimateRowHeight(values.title, titleWidth));
    }
    return out;
  }, [rows, rowHeights, titleWidth]);

  const firstVisible = rowAt(offsets, viewport.top);
  const lastVisible = rowAt(offsets, viewport.top + viewport.height);

  function handleScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (rowAt(offsets, el.scrollTop) !== firstVisible || rowAt(offsets, el.scrollTop + el.clientHeight) !== lastVisible) {
      setViewport({ top: el.scrollTop, height: el.clientHeight });
    }
  }

  // The row containing the focused cell stays rendered even when scrolled out
  // of the window, so scrolling never interrupts (or commits) an edit.
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);

  function focusCell(from: HTMLElement, row: number, col: number) {
    if (row < 0 || row >= rows.length) return;
    const table = from.closest("table");
    const find = () => table?.querySelector<HTMLElement>(`[data-sheet-cell="${row}:${col}"]`);
    if (!find()) {
      // Fast keyboard navigation can outrun scroll events, so the target row
      // may not be rendered yet: widen the window to include it right away.
      // Render around the target row; focusing it then scrolls it into view.
      flushSync(() => setViewport((prev) => ({ ...prev, top: offsets[row] })));
    }
    find()?.focus();
  }

  if (rows.length === 0 && !showCreateRow) {
    return <p className="py-8 text-center text-xs text-fg-muted">No tasks found.</p>;
  }

  const savingCount = Object.keys(pending).length + creating;
  const renderStart = Math.max(0, firstVisible - OVERSCAN);
  const renderEnd = Math.min(rows.length, lastVisible + 1 + OVERSCAN);
  const renderIndices: number[] = [];
  for (let i = renderStart; i < renderEnd; i++) renderIndices.push(i);
  const focusedIndex = focusedRowId ? rows.findIndex((r) => r.task.id === focusedRowId) : -1;
  if (focusedIndex !== -1 && (focusedIndex < renderStart || focusedIndex >= renderEnd)) {
    renderIndices.push(focusedIndex);
    renderIndices.sort((a, b) => a - b);
  }
  const lastRendered = renderIndices.at(-1) ?? -1;
  const bottomSpacer = offsets[rows.length] - offsets[lastRendered + 1];
  const tableWidth = INDEX_COL_WIDTH + columns.reduce((sum, c) => sum + widths[c.key], 0);

  return (
    <div>
      <div className="mb-2 flex min-h-[20px] items-center justify-between gap-3 text-[11px]">
        {error ? (
          <div className="flex min-w-0 items-center gap-2 text-red-400">
            <span className="truncate">Couldn&apos;t save {error}</span>
            <button
              onClick={() => setError(null)}
              className="cursor-pointer shrink-0 rounded p-0.5 hover:bg-bg-secondary"
              aria-label="Dismiss error"
            >
              <X size={11} />
            </button>
          </div>
        ) : (
          <span className="text-fg-muted">
            {rows.length} task{rows.length !== 1 && "s"}
            {canEdit ? " · click any cell to edit" : " · read-only"}
          </span>
        )}
        <span className={`flex shrink-0 items-center gap-1 text-fg-muted ${savingCount > 0 ? "" : "invisible"}`}>
          <Loader2 size={11} className="animate-spin" />
          Saving…
        </span>
      </div>

      <div
        ref={observeViewport}
        onScroll={handleScroll}
        className="max-h-[70vh] overflow-auto rounded-md border border-border bg-bg-primary"
      >
        <table
          className="table-fixed border-separate border-spacing-0 text-left"
          style={{ width: tableWidth }}
        >
          <colgroup>
            <col style={{ width: INDEX_COL_WIDTH }} />
            {columns.map((c) => (
              <col key={c.key} data-col={c.key} style={{ width: widths[c.key] }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 border-b border-r border-border bg-bg-secondary px-2 py-2 text-[10px] font-medium text-fg-muted">
                #
              </th>
              {columns.map((c, i) => {
                const active = sort?.key === c.key ? sort.dir : null;
                const SortIcon = active === "asc" ? ArrowUp : active === "desc" ? ArrowDown : ArrowUpDown;
                return (
                  <th
                    key={c.key}
                    aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                    className={`sticky top-0 border-b border-r border-border bg-bg-secondary p-0 last:border-r-0 ${
                      i === 0 ? "z-30" : "z-20"
                    }`}
                    style={i === 0 ? { left: INDEX_COL_WIDTH } : undefined}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      title={`Sort by ${c.label.toLowerCase()}`}
                      className={`group/sort flex w-full cursor-pointer items-center gap-1 px-2 py-2 text-[10px] font-medium uppercase tracking-wider transition-colors hover:bg-bg-elevated hover:text-fg-secondary focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent ${
                        active ? "text-accent" : "text-fg-muted"
                      } ${c.key === "points" ? "flex-row-reverse" : ""}`}
                    >
                      <span className="truncate">{c.label}</span>
                      <SortIcon
                        size={10}
                        className={`shrink-0 ${active ? "" : "opacity-0 group-hover/sort:opacity-60"}`}
                      />
                    </button>
                    <ColumnResizeHandle
                      columnKey={c.key}
                      label={c.label}
                      width={widths[c.key]}
                      onResize={(w) => resizeColumn(c.key, w)}
                      onReset={() => resizeColumn(c.key, DEFAULT_WIDTHS[c.key])}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody
            onFocus={(e) => {
              const id = (e.target as HTMLElement).closest<HTMLElement>("tr[data-row-id]")?.dataset.rowId ?? null;
              if (id !== focusedRowId) setFocusedRowId(id);
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusedRowId(null);
            }}
          >
            {showCreateRow && (
              <tr className="group">
                <td className="sticky left-0 z-10 border-b border-r border-border-subtle bg-bg-primary p-0 text-center align-middle text-fg-muted">
                  <span className="flex items-center justify-center py-1.5">
                    {creating > 0 ? <Loader2 size={11} className="animate-spin" /> : <Plus size={12} />}
                  </span>
                </td>
                <td className={`sticky z-10 bg-bg-primary ${tdClass}`} style={{ left: INDEX_COL_WIDTH }}>
                  <input
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        createRow();
                      } else if (e.key === "Escape") {
                        setNewTitle("");
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder="New task…"
                    aria-label="New task title"
                    className="block w-full bg-transparent px-2 py-1.5 font-sans text-xs leading-4 text-fg-primary outline-none placeholder:text-fg-muted/60 focus:bg-accent/5 focus:ring-1 focus:ring-inset focus:ring-accent"
                  />
                </td>
                {showBoard && (
                  <td className={tdClass}>
                    {!boardId && boards.length > 0 && (
                      <div className="flex items-center overflow-hidden whitespace-nowrap px-2 py-1">
                        <DropdownPicker
                          portal
                          value={targetBoardId!}
                          onChange={setNewBoardId}
                          options={boards.map((b) => ({ value: b.id, label: b.name }))}
                        />
                      </div>
                    )}
                  </td>
                )}
                <td colSpan={columns.length - (showBoard ? 2 : 1)} className={tdClass}>
                  <span className="block truncate px-2 py-1.5 text-[10px] text-fg-muted">
                    {newTitle.trim() ? "Press Enter to create · Esc to clear" : ""}
                  </span>
                </td>
              </tr>
            )}
            {renderIndices.map((rowIndex, i) => {
              const { task, values } = rows[rowIndex];
              // Rows skipped since the previously rendered one are replaced by a spacer.
              const gap = offsets[rowIndex] - offsets[i === 0 ? 0 : renderIndices[i - 1] + 1];
              const rowSaving = Object.keys(pending).some((k) => k.startsWith(`${task.id}:`));
              const cellProps = (col: number) => ({
                "data-sheet-cell": `${rowIndex}:${col}`,
                onNavigate: (from: HTMLElement, dir: 1 | -1) => focusCell(from, rowIndex + dir, col),
              });

              return (
                <Fragment key={task.id}>
                  {gap > 0 && (
                    <tr aria-hidden style={{ height: gap }}>
                      <td colSpan={columns.length + 1} className="p-0" />
                    </tr>
                  )}
                  <tr ref={observeRow} data-row-id={task.id} className="group" style={{ height: MIN_ROW_HEIGHT }}>
                    {/* Row number / open link */}
                    <td className="sticky left-0 z-10 border-b border-r border-border-subtle bg-bg-primary p-0 text-center align-middle group-hover:bg-bg-secondary">
                      <Link
                        href={`/w/${workspaceId}/b/${task.boardId ?? task.board?.id ?? boardId}/t/${task.id}`}
                        className="flex h-full items-center justify-center py-1.5 font-mono text-[10px] text-fg-muted hover:text-accent"
                        title="Open task"
                      >
                        {rowSaving ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : (
                          <>
                            <span className="group-hover:hidden">{rowIndex + 1}</span>
                            <ArrowUpRight size={12} className="hidden group-hover:block" />
                          </>
                        )}
                      </Link>
                    </td>

                    {/* Title */}
                    <td
                      className={`sticky z-10 bg-bg-primary group-hover:bg-bg-secondary ${tdClass}`}
                      style={{ left: INDEX_COL_WIDTH }}
                    >
                      <TitleCell
                        {...cellProps(0)}
                        value={values.title}
                        disabled={!canEdit}
                        onCommit={(raw) => {
                          const title = raw.replace(/[\r\n]+/g, " ").trim();
                          if (!title) {
                            setError(`“${values.title}”: Task title is required`);
                            return false;
                          }
                          commit(task, values, "title", title);
                        }}
                      />
                    </td>

                    {/* Board (read-only) */}
                    {showBoard && (
                      <td className={tdClass}>
                        {task.board && (
                          <Link
                            href={`/w/${workspaceId}/b/${task.board.id}`}
                            className="block truncate px-2 py-1.5 text-[11px] text-fg-secondary transition-colors hover:text-accent"
                            title={task.board.name}
                          >
                            {task.board.name}
                          </Link>
                        )}
                      </td>
                    )}

                    {/* Description */}
                    <td className={tdClass}>
                      <DescriptionCell
                        data-sheet-cell={`${rowIndex}:9`}
                        value={values.description}
                        disabled={!canEdit}
                        onCommit={(description) => commit(task, values, "description", description.trim())}
                      />
                    </td>

                    {/* Status */}
                    <td className={tdClass}>
                      <div className="flex items-center overflow-hidden whitespace-nowrap px-2 py-1">
                        <DropdownPicker
                          portal
                          disabled={!canEdit}
                          value={values.status}
                          onChange={(v) => commit(task, values, "status", v as TaskStatus)}
                          options={TASK_STATUSES.map((s) => ({
                            value: s,
                            label: STATUS_LABELS[s],
                            color: STATUS_COLORS[s],
                          }))}
                        />
                      </div>
                    </td>

                    {/* Priority */}
                    <td className={tdClass}>
                      <div className="flex items-center overflow-hidden whitespace-nowrap px-2 py-1">
                        <DropdownPicker
                          portal
                          disabled={!canEdit}
                          value={values.priority}
                          onChange={(v) => commit(task, values, "priority", v as TaskPriority)}
                          options={TASK_PRIORITIES.map((p) => ({
                            value: p,
                            label: PRIORITY_LABELS[p],
                            color: PRIORITY_COLORS[p],
                          }))}
                        />
                      </div>
                    </td>

                    {/* Assignees */}
                    <td className={tdClass}>
                      <MultiPickerCell
                        data-sheet-cell={`${rowIndex}:3`}
                        selected={values.assigneeIds}
                        disabled={!canEdit}
                        placeholder="Unassigned"
                        searchPlaceholder="Search members…"
                        options={members.map((m) => ({
                          value: m.id,
                          label: m.name ?? m.email ?? "Unknown",
                          node: (
                            <>
                              <UserAvatar name={m.name} image={m.image} size={16} />
                              <span className="truncate">{m.name ?? m.email ?? "Unknown"}</span>
                            </>
                          ),
                        }))}
                        onChange={(ids) => commit(task, values, "assigneeIds", ids)}
                        renderValue={(ids) => (
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="flex shrink-0 -space-x-1">
                              {ids.slice(0, 3).map((id) => {
                                const u = userMap.get(id);
                                return (
                                  <UserAvatar
                                    key={id}
                                    name={u?.name}
                                    image={u?.image}
                                    size={16}
                                    className="ring-1 ring-bg-primary"
                                  />
                                );
                              })}
                            </span>
                            <span className="truncate text-fg-secondary">
                              {ids.length === 1 ? (userMap.get(ids[0])?.name ?? "Unknown") : `${ids.length} people`}
                            </span>
                          </span>
                        )}
                      />
                    </td>

                    {/* Tags */}
                    <td className={tdClass}>
                      <MultiPickerCell
                        data-sheet-cell={`${rowIndex}:4`}
                        selected={values.tagIds}
                        disabled={!canEdit}
                        placeholder="No tags"
                        searchPlaceholder="Search tags…"
                        emptyText="No tags in this workspace"
                        options={tags.map((t) => ({
                          value: t.id,
                          label: t.name,
                          node: <TagChip name={t.name} color={t.color} />,
                        }))}
                        onChange={(ids) => commit(task, values, "tagIds", ids)}
                        renderValue={(ids) => (
                          <span className="flex min-w-0 items-center gap-1 overflow-hidden">
                            {ids.map((id) => {
                              const t = tagMap.get(id);
                              return t ? <TagChip key={id} name={t.name} color={t.color} /> : null;
                            })}
                          </span>
                        )}
                      />
                    </td>

                    {/* Sprints */}
                    <td className={tdClass}>
                      <MultiPickerCell
                        data-sheet-cell={`${rowIndex}:5`}
                        selected={values.sprintIds}
                        disabled={!canEdit}
                        placeholder="No sprint"
                        searchPlaceholder="Search sprints…"
                        emptyText="No active sprints"
                        options={[
                          ...sprints,
                          // Keep inactive sprints the task is already in, so they can be removed.
                          ...values.sprintIds
                            .filter((id) => !sprints.some((s) => s.id === id))
                            .flatMap((id) => (sprintMap.has(id) ? [sprintMap.get(id)!] : [])),
                        ].map((s) => ({
                          value: s.id,
                          label: s.title,
                          node: <span className="truncate">{s.title}</span>,
                        }))}
                        onChange={(ids) => commit(task, values, "sprintIds", ids)}
                        renderValue={(ids) => (
                          <span className="truncate text-fg-secondary">
                            {ids.map((id) => sprintMap.get(id)?.title ?? "Unknown sprint").join(", ")}
                          </span>
                        )}
                      />
                    </td>

                    {/* Start date */}
                    <td className={tdClass}>
                      <SheetDateCell
                        {...cellProps(6)}
                        value={values.startDate}
                        disabled={!canEdit}
                        onInvalid={() => setError(`“${values.title}”: Enter the start date as ${DATE_TEXT_FORMAT}`)}
                        onCommit={(startDate) => {
                          if (startDate && values.dueDate && startDate > values.dueDate) {
                            setError(`“${values.title}”: Start date must be on or before due date`);
                            return false;
                          }
                          commit(task, values, "startDate", startDate);
                        }}
                      />
                    </td>

                    {/* Due date */}
                    <td className={tdClass}>
                      <SheetDateCell
                        {...cellProps(7)}
                        value={values.dueDate}
                        disabled={!canEdit}
                        onInvalid={() => setError(`“${values.title}”: Enter the due date as ${DATE_TEXT_FORMAT}`)}
                        onCommit={(dueDate) => {
                          if (dueDate && values.startDate && values.startDate > dueDate) {
                            setError(`“${values.title}”: Due date must be on or after start date`);
                            return false;
                          }
                          commit(task, values, "dueDate", dueDate);
                        }}
                      />
                    </td>

                    {/* Points */}
                    <td className={tdClass}>
                      <PointsCell
                        {...cellProps(8)}
                        value={values.points}
                        disabled={!canEdit}
                        onCommit={(points) => void commit(task, values, "points", points)}
                      />
                    </td>

                    {/* Comments (read-only) */}
                    <td className={tdClass}>
                      <CommentsCell
                        data-sheet-cell={`${rowIndex}:10`}
                        taskId={task.id}
                        count={task.commentCount ?? 0}
                        taskHref={`/w/${workspaceId}/b/${task.boardId ?? task.board?.id ?? boardId}/t/${task.id}`}
                      />
                    </td>
                  </tr>
                </Fragment>
              );
            })}
            {bottomSpacer > 0 && (
              <tr aria-hidden style={{ height: bottomSpacer }}>
                <td colSpan={columns.length + 1} className="p-0" />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Column resize handle ─────────────────────────────────────────────── */

/**
 * Drag left/right on a header's right edge to resize the column.
 * Double-click resets to the default width; ←/→ (Shift for bigger steps)
 * resize from the keyboard.
 *
 * While dragging, the <col> and <table> widths are written straight to the
 * DOM; React state is only updated once on release. Re-rendering the whole
 * sheet on every pointermove is far too slow with hundreds of rows.
 */
function ColumnResizeHandle({
  columnKey,
  label,
  width,
  onResize,
  onReset,
}: {
  columnKey: ColumnKey;
  label: string;
  width: number;
  onResize: (width: number) => void;
  onReset: () => void;
}) {
  const drag = useRef<{
    startX: number;
    startWidth: number;
    width: number;
    col: HTMLElement | null;
    table: HTMLElement | null;
    startTableWidth: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    // Single state update (and localStorage write) for the whole drag.
    if (d.width !== d.startWidth) onResize(d.width);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label} column`}
      aria-valuenow={width}
      aria-valuemin={minWidthOf(columnKey)}
      aria-valuemax={MAX_COL_WIDTH}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const table = e.currentTarget.closest("table");
        drag.current = {
          startX: e.clientX,
          startWidth: width,
          width,
          col: table?.querySelector<HTMLElement>(`col[data-col="${columnKey}"]`) ?? null,
          table,
          startTableWidth: table?.getBoundingClientRect().width ?? 0,
        };
        setDragging(true);
        // Keep the resize cursor and avoid selecting text while dragging across the sheet.
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const next = clampWidth(d.startWidth + e.clientX - d.startX, columnKey);
        if (next === d.width) return;
        d.width = next;
        if (d.col) d.col.style.width = `${next}px`;
        if (d.table) d.table.style.width = `${d.startTableWidth + next - d.startWidth}px`;
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 50 : 10;
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          onResize(width - step);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          onResize(width + step);
        }
      }}
      className="group/resize absolute inset-y-0 right-0 z-10 flex w-2 cursor-col-resize touch-none justify-end outline-none"
    >
      <span
        className={`h-full w-0.5 transition-colors ${
          dragging ? "bg-accent" : "bg-transparent group-hover/resize:bg-accent/50 group-focus-visible/resize:bg-accent"
        }`}
      />
    </div>
  );
}

/* ─── Cells ────────────────────────────────────────────────────────────── */

/**
 * Wrapping title cell: a textarea that grows to fit its text. An invisible
 * copy of the text in the same grid cell sets the height, so it also reflows
 * when the column is resized. Same keys as the other text cells (Enter moves down and
 * never inserts a newline; Escape cancels).
 */
function TitleCell({
  value,
  onCommit,
  onNavigate,
  disabled,
  "data-sheet-cell": dataCell,
}: {
  value: string;
  onCommit: (value: string) => boolean | void;
  onNavigate: (from: HTMLElement, dir: 1 | -1) => void;
  disabled?: boolean;
  "data-sheet-cell": string;
}) {
  const cancelled = useRef(false);
  // The textarea and the invisible ::after copy must share these text/box styles.
  const shared = "col-start-1 row-start-1 px-2 py-1.5 font-sans text-xs leading-4 whitespace-pre-wrap break-words";

  return (
    <div
      // Remount when the underlying value changes so the draft resets to it.
      key={value}
      data-replica={value}
      className="grid after:invisible after:col-start-1 after:row-start-1 after:px-2 after:py-1.5 after:font-sans after:text-xs after:leading-4 after:whitespace-pre-wrap after:break-words after:content-[attr(data-replica)]"
    >
      <textarea
        rows={1}
        defaultValue={value}
        disabled={disabled}
        data-sheet-cell={dataCell}
        className={`${shared} block w-full resize-none overflow-hidden bg-transparent text-fg-primary outline-none focus:bg-accent/5 focus:ring-1 focus:ring-inset focus:ring-accent disabled:cursor-default`}
        onInput={(e) => {
          (e.currentTarget.parentElement as HTMLElement).dataset.replica = e.currentTarget.value;
        }}
        onFocus={() => {
          cancelled.current = false;
        }}
        onBlur={(e) => {
          const el = e.currentTarget;
          const reset = () => {
            el.value = value;
            (el.parentElement as HTMLElement).dataset.replica = value;
          };
          if (cancelled.current) return reset();
          if (el.value === value) return;
          if (onCommit(el.value) === false) reset();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onNavigate(e.currentTarget, e.shiftKey ? -1 : 1);
            if (document.activeElement === e.currentTarget) e.currentTarget.blur();
          } else if (e.key === "Escape") {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/**
 * Description cell: a one-line preview that opens a multi-line editor over
 * the cell. Saves on ⌘/Ctrl+Enter, clicking outside or scrolling the sheet;
 * Escape cancels. (Portaled so the sheet's scroll container can't clip it.)
 */
function DescriptionCell({
  value,
  disabled,
  onCommit,
  "data-sheet-cell": dataCell,
}: {
  value: string;
  disabled?: boolean;
  onCommit: (value: string) => void;
  "data-sheet-cell": string;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function close(save: boolean, refocus: boolean) {
    const draft = textareaRef.current?.value;
    setAnchor(null);
    if (save && draft !== undefined && draft !== value) onCommit(draft);
    if (refocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!anchor) return;
    function saveAndClose() {
      const draft = textareaRef.current?.value;
      setAnchor(null);
      if (draft !== undefined && draft !== value) onCommit(draft);
    }
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      saveAndClose();
    }
    function onScroll(e: Event) {
      if (panelRef.current?.contains(e.target as Node)) return;
      saveAndClose();
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", saveAndClose);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", saveAndClose);
    };
  }, [anchor, value, onCommit]);

  const preview = descriptionPreview(value);

  const PANEL_MIN_WIDTH = 380;
  const PANEL_HEIGHT = 220;
  let panelStyle: React.CSSProperties | undefined;
  if (anchor) {
    const width = Math.max(anchor.width, PANEL_MIN_WIDTH);
    panelStyle = {
      width,
      left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(anchor.top, window.innerHeight - PANEL_HEIGHT - 8)),
    };
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-sheet-cell={dataCell}
        title={value ? value.slice(0, 500) : undefined}
        onClick={(e) => {
          if (anchor) return close(true, false);
          setAnchor(e.currentTarget.getBoundingClientRect());
        }}
        className={`block h-full min-h-[30px] w-full cursor-pointer truncate px-2 py-1 text-left text-[11px] outline-none focus:bg-accent/5 focus:ring-1 focus:ring-inset focus:ring-accent disabled:cursor-default ${
          anchor ? "bg-accent/5 ring-1 ring-inset ring-accent" : ""
        } ${preview ? "text-fg-secondary" : "text-fg-muted/60"}`}
      >
        {preview || (disabled ? "" : "Add description")}
      </button>

      {anchor &&
        createPortal(
          <div
            ref={panelRef}
            style={panelStyle}
            className="fixed z-50 flex flex-col overflow-hidden rounded-md border border-accent/60 bg-bg-elevated shadow-lg"
          >
            <textarea
              ref={textareaRef}
              autoFocus
              defaultValue={value}
              placeholder="Add a description…"
              onFocus={(e) => {
                const end = e.currentTarget.value.length;
                e.currentTarget.setSelectionRange(end, end);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  close(false, true);
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  close(true, true);
                }
              }}
              className="w-full flex-1 resize-none bg-transparent p-2.5 font-mono text-xs leading-relaxed text-fg-primary outline-none placeholder:text-fg-muted"
              style={{ height: PANEL_HEIGHT - 28 }}
            />
            <div className="flex items-center justify-between border-t border-border px-2.5 py-1.5 text-[10px] text-fg-muted">
              <span>Markdown supported</span>
              <span>
                <kbd className="font-sans">⌘/Ctrl ↵</kbd> save · <kbd className="font-sans">Esc</kbd> cancel
              </span>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * Points cell: a text field that only accepts digits (a type="number" input
 * lets through "-", "e", "." and reports unparseable text as "", which read
 * as "clear the points"). Commits on blur / Enter; empty clears the value.
 * Enter / Shift+Enter move to the cell below / above; Escape cancels.
 * `onCommit` may return false to reject the value and restore the old one.
 */
function PointsCell({
  value,
  onCommit,
  onNavigate,
  disabled,
  "data-sheet-cell": dataCell,
}: {
  value: number | null;
  onCommit: (value: number | null) => boolean | void;
  onNavigate: (from: HTMLElement, dir: 1 | -1) => void;
  disabled?: boolean;
  "data-sheet-cell": string;
}) {
  const cancelled = useRef(false);
  const display = value == null ? "" : String(value);

  return (
    <input
      // Remount when the underlying value changes so the draft resets to it.
      key={display}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={POINTS_MAX_DIGITS}
      defaultValue={display}
      disabled={disabled}
      placeholder="—"
      aria-label="Points"
      data-sheet-cell={dataCell}
      className={`${cellInputClass} text-right`}
      onInput={(e) => {
        const el = e.currentTarget;
        const digits = el.value.replace(/\D/g, "");
        if (digits === el.value) return;
        // Drop the rejected characters, keeping the caret where it was.
        const caret = (el.selectionStart ?? el.value.length) - (el.value.length - digits.length);
        el.value = digits;
        el.setSelectionRange(Math.max(0, caret), Math.max(0, caret));
      }}
      onFocus={() => {
        cancelled.current = false;
      }}
      onBlur={(e) => {
        const el = e.currentTarget;
        // Server treats 0 as "no points"; leading zeros are dropped.
        const next = el.value === "" ? null : Number(el.value) || null;
        if (cancelled.current || next === value || onCommit(next) === false) el.value = display;
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          // Moving focus blurs this input, which commits it.
          onNavigate(e.currentTarget, e.shiftKey ? -1 : 1);
          if (document.activeElement === e.currentTarget) e.currentTarget.blur();
        } else if (e.key === "Escape") {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/**
 * Date cell: a plain text field in MM-DD-YYYY (no calendar picker). Digits are
 * shaped into the format as you type; pasted dates with "/" or "." also work.
 * Commits a "YYYY-MM-DD" value on blur / Enter, or "" when emptied.
 * Enter / Shift+Enter move down / up; Escape cancels.
 * `onCommit` may return false to reject the value and restore the old one.
 */
function SheetDateCell({
  value,
  onCommit,
  onInvalid,
  onNavigate,
  disabled,
  "data-sheet-cell": dataCell,
}: {
  value: string; // "YYYY-MM-DD" or ""
  onCommit: (value: string) => boolean | void;
  onInvalid: () => void;
  onNavigate: (from: HTMLElement, dir: 1 | -1) => void;
  disabled?: boolean;
  "data-sheet-cell": string;
}) {
  const cancelled = useRef(false);
  const display = formatDateText(value);

  return (
    <input
      // Remount when the underlying value changes so the draft resets to it.
      key={value}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={10}
      defaultValue={display}
      disabled={disabled}
      placeholder={disabled ? "" : DATE_TEXT_FORMAT}
      data-sheet-cell={dataCell}
      className={cellInputClass}
      onInput={(e) => {
        const el = e.currentTarget;
        const raw = el.value;
        // A complete date with separators (typed or pasted): normalize it.
        const parsed = /[/.]/.test(raw) ? parseDateText(raw) : null;
        if (parsed) {
          el.value = formatDateText(parsed);
          return;
        }
        // Only reshape while typing at the end, so editing mid-text keeps the caret put.
        if (el.selectionStart === raw.length) el.value = maskDateText(raw);
      }}
      onFocus={() => {
        cancelled.current = false;
      }}
      onBlur={(e) => {
        const el = e.currentTarget;
        if (cancelled.current) {
          el.value = display;
          return;
        }
        if (el.value.trim() === display) {
          el.value = display;
          return;
        }
        const next = parseDateText(el.value);
        if (next === null) {
          onInvalid();
          el.value = display;
          return;
        }
        if (next === value) {
          el.value = display;
          return;
        }
        if (onCommit(next) === false) el.value = display;
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          // Moving focus blurs this input, which commits it.
          onNavigate(e.currentTarget, e.shiftKey ? -1 : 1);
          if (document.activeElement === e.currentTarget) e.currentTarget.blur();
        } else if (e.key === "Escape") {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

type SheetComment = {
  id: string;
  text: string;
  createdAt: Date | string;
  user: { id: string; name: string | null; image: string | null };
};

function formatCommentTime(d: Date | string): string {
  const date = new Date(d);
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/**
 * Comment count for a row; click to read the thread in a popover. Comments
 * are fetched when the popover opens, so the sheet itself only loads counts.
 * (Portaled so the sheet's scroll container can't clip it.)
 */
function CommentsCell({
  taskId,
  count,
  taskHref,
  "data-sheet-cell": dataCell,
}: {
  taskId: string;
  count: number;
  taskHref: string;
  "data-sheet-cell": string;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [comments, setComments] = useState<SheetComment[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  // The count changed on the server (comment added / deleted): drop the cached thread.
  const [prevCount, setPrevCount] = useState(count);
  if (count !== prevCount) {
    setPrevCount(count);
    setComments(null);
  }

  const close = (refocus = false) => {
    setAnchor(null);
    if (refocus) triggerRef.current?.focus();
  };

  async function load() {
    const id = ++requestId.current;
    setLoading(true);
    setLoadError(null);
    let result: Awaited<ReturnType<typeof getTaskComments>>;
    try {
      result = await getTaskComments(taskId);
    } catch {
      result = { error: "Network error — couldn't load comments" };
    }
    if (id !== requestId.current) return; // a newer request superseded this one
    setLoading(false);
    if ("error" in result) setLoadError(result.error ?? "Couldn't load comments");
    else setComments(result.comments);
  }

  useEffect(() => {
    if (!anchor) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setAnchor(null);
    }
    function onScroll(e: Event) {
      if (panelRef.current?.contains(e.target as Node)) return;
      setAnchor(null);
    }
    function onResize() {
      setAnchor(null);
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor]);

  // Start at the newest comment.
  useEffect(() => {
    if (anchor && comments && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [anchor, comments]);

  const shown = comments?.length ?? count;

  const PANEL_WIDTH = 340;
  const PANEL_MAX_HEIGHT = 360;
  let panelStyle: React.CSSProperties | undefined;
  if (anchor) {
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - PANEL_WIDTH - 8));
    const openUp = anchor.bottom + PANEL_MAX_HEIGHT > window.innerHeight && anchor.top > PANEL_MAX_HEIGHT;
    panelStyle = openUp
      ? { left, bottom: window.innerHeight - anchor.top + 2, width: PANEL_WIDTH, maxHeight: PANEL_MAX_HEIGHT }
      : { left, top: anchor.bottom + 2, width: PANEL_WIDTH, maxHeight: PANEL_MAX_HEIGHT };
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-sheet-cell={dataCell}
        title={shown > 0 ? `${shown} comment${shown !== 1 ? "s" : ""}` : "No comments"}
        aria-label={shown > 0 ? `Show ${shown} comment${shown !== 1 ? "s" : ""}` : "Show comments"}
        onClick={(e) => {
          if (anchor) return close();
          setAnchor(e.currentTarget.getBoundingClientRect());
          load();
        }}
        className={`group/comments flex h-full min-h-[30px] w-full cursor-pointer items-center gap-1.5 px-2 py-1 text-left font-mono text-[11px] outline-none focus:bg-accent/5 focus:ring-1 focus:ring-inset focus:ring-accent ${
          anchor ? "bg-accent/5 ring-1 ring-inset ring-accent" : ""
        }`}
      >
        {shown > 0 ? (
          <>
            <MessageSquare size={11} className="shrink-0 text-accent" />
            <span className="text-fg-secondary">{shown}</span>
          </>
        ) : (
          <MessageSquare size={11} className="shrink-0 text-fg-muted opacity-0 group-hover/comments:opacity-40" />
        )}
      </button>

      {anchor &&
        createPortal(
          <div
            ref={panelRef}
            style={panelStyle}
            className="fixed z-50 flex flex-col overflow-hidden rounded-md border border-border bg-bg-elevated shadow-lg"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                close(true);
              }
            }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary">
                <MessageSquare size={11} className="text-accent" />
                Comments
                <span className="text-fg-muted">({shown})</span>
                {loading && comments && <Loader2 size={10} className="animate-spin text-fg-muted" />}
              </span>
              <button
                type="button"
                autoFocus
                onClick={() => close(true)}
                className="cursor-pointer rounded p-0.5 text-fg-muted hover:bg-bg-secondary hover:text-fg-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                aria-label="Close comments"
              >
                <X size={11} />
              </button>
            </div>

            <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
              {comments === null && loading && (
                <p className="flex items-center gap-1.5 text-[11px] text-fg-muted">
                  <Loader2 size={11} className="animate-spin" />
                  Loading comments…
                </p>
              )}
              {loadError && <p className="text-[11px] text-red-400">{loadError}</p>}
              {comments?.length === 0 && <p className="text-[11px] text-fg-muted">No comments yet.</p>}
              {comments?.map((c) => (
                <div key={c.id} className="rounded-md border border-border-subtle bg-bg-primary/60 p-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <UserAvatar name={c.user.name} image={c.user.image} size={16} />
                    <span className="truncate text-[11px] font-medium text-fg-primary">{c.user.name ?? "Unknown"}</span>
                    <span className="shrink-0 text-[10px] text-fg-muted">{formatCommentTime(c.createdAt)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap wrap-break-word text-xs text-fg-secondary">
                    <Linkify text={c.text} />
                  </p>
                </div>
              ))}
            </div>

            <div className="border-t border-border px-2.5 py-1.5 text-[10px]">
              <Link href={taskHref} className="inline-flex items-center gap-1 text-fg-muted transition-colors hover:text-accent">
                Open task to reply
                <ArrowUpRight size={10} />
              </Link>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

interface PickerOption {
  value: string;
  label: string;
  node: React.ReactNode;
}

/**
 * Multi-select cell. The dropdown is portaled to <body> so it isn't clipped
 * by the sheet's scroll container. Every toggle saves immediately.
 */
function MultiPickerCell({
  selected,
  options,
  onChange,
  renderValue,
  placeholder,
  searchPlaceholder,
  emptyText = "Nothing to choose from",
  disabled,
  "data-sheet-cell": dataCell,
}: {
  selected: string[];
  options: PickerOption[];
  onChange: (values: string[]) => void;
  renderValue: (values: string[]) => React.ReactNode;
  placeholder: string;
  searchPlaceholder: string;
  emptyText?: string;
  disabled?: boolean;
  "data-sheet-cell": string;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = (refocus = false) => {
    setAnchor(null);
    if (refocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!anchor) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setAnchor(null);
    }
    function onScroll(e: Event) {
      if (panelRef.current?.contains(e.target as Node)) return;
      setAnchor(null);
    }
    function onResize() {
      setAnchor(null);
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor]);

  const filtered = query
    ? options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase()))
    : options;

  function toggle(value: string) {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  }

  const PANEL_WIDTH = 220;
  const PANEL_MAX_HEIGHT = 260;
  let panelStyle: React.CSSProperties | undefined;
  if (anchor) {
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - PANEL_WIDTH - 8));
    const openUp = anchor.bottom + PANEL_MAX_HEIGHT > window.innerHeight && anchor.top > PANEL_MAX_HEIGHT;
    panelStyle = openUp
      ? { left, bottom: window.innerHeight - anchor.top + 2, width: PANEL_WIDTH }
      : { left, top: anchor.bottom + 2, width: PANEL_WIDTH };
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-sheet-cell={dataCell}
        onClick={(e) => {
          if (anchor) return close();
          setQuery("");
          setAnchor(e.currentTarget.getBoundingClientRect());
        }}
        className={`flex h-full min-h-[30px] w-full cursor-pointer items-center px-2 py-1 text-left text-[11px] outline-none focus:bg-accent/5 focus:ring-1 focus:ring-inset focus:ring-accent disabled:cursor-default ${
          anchor ? "bg-accent/5 ring-1 ring-inset ring-accent" : ""
        }`}
      >
        {selected.length > 0 ? renderValue(selected) : <span className="text-fg-muted/60">{placeholder}</span>}
      </button>

      {anchor &&
        createPortal(
          <div
            ref={panelRef}
            style={panelStyle}
            className="fixed z-50 flex flex-col overflow-hidden rounded-md border border-border bg-bg-elevated shadow-lg"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                close(true);
              }
            }}
          >
            {options.length > 5 && (
              <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
                <Search size={11} className="shrink-0 text-fg-muted" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && filtered[0]) {
                      e.preventDefault();
                      toggle(filtered[0].value);
                    }
                  }}
                  placeholder={searchPlaceholder}
                  className="w-full bg-transparent text-[11px] text-fg-primary outline-none placeholder:text-fg-muted"
                />
              </div>
            )}
            <div className="overflow-y-auto py-1" style={{ maxHeight: PANEL_MAX_HEIGHT - 36 }}>
              {filtered.map((opt, i) => {
                const isSelected = selected.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    autoFocus={options.length <= 5 && i === 0}
                    onClick={() => toggle(opt.value)}
                    className={`flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-fg-primary transition-colors hover:bg-bg-secondary focus:bg-bg-secondary focus:outline-none ${
                      isSelected ? "bg-accent/5" : ""
                    }`}
                  >
                    <span
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border ${
                        isSelected ? "border-accent bg-accent text-white" : "border-border"
                      }`}
                    >
                      {isSelected && <Check size={9} strokeWidth={3} />}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5">{opt.node}</span>
                  </button>
                );
              })}
              {filtered.length === 0 && (
                <p className="px-2.5 py-2 text-[11px] text-fg-muted">{options.length === 0 ? emptyText : "No matches"}</p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function TagChip({ name, color }: { name: string; color: string | null }) {
  const c = color ?? "#9c9c98";
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-medium"
      style={{ backgroundColor: `${c}20`, color: c }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c }} />
      {name}
    </span>
  );
}
