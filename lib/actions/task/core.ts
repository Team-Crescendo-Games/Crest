"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { TaskStatus, TaskPriority } from "@/prisma/generated/prisma/enums";
import { PRIORITY_ORDER, type SortOption } from "@/lib/task-enums";
import { revalidateTask } from "@/lib/actions/revalidation-helpers";
import { requireTaskMembership, logActivity, buildOrderBy } from "./helpers";
import { parseFormData } from "@/lib/validations/helpers";
import {
  createTaskSchema,
  updateTaskSchema,
  updateTaskStatusSchema,
  updateTaskPrioritySchema,
  moveTaskToBoardSchema,
  updateTaskDueDateSchema,
  updateTaskDatesSchema,
  updateTaskTitleSchema,
  updateTaskPointsSchema,
  updateTaskDescriptionSchema,
} from "@/lib/validations/task";

// ─── Load paginated tasks for any column ────────────────────────────────────

export async function loadColumnTasks(
  boardId: string,
  workspaceId: string,
  status: string,
  offset: number,
  limit: number,
  filters?: {
    q?: string;
    priorities?: string[];
    tagFilters?: string[];
    assigneeFilters?: string[];
    /** Scope to a specific sprint instead of a board */
    sprintId?: string;
    /** Scope to tasks assigned to a specific user (workspace-wide) */
    assigneeUserId?: string;
    /** Sort options */
    sorts?: SortOption[];
  },
) {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");

  const membership = await prisma.workspaceMember.findUnique({
    where: {
      userId_workspaceId: { userId: session.user.id, workspaceId },
    },
  });
  if (!membership) throw new Error("Not a member");

  // Build the where-clause based on the scoping mode
  const taskWhere: Record<string, unknown> = {
    status: status as TaskStatus,
  };

  if (filters?.sprintId) {
    // Sprint-scoped: tasks belonging to a specific sprint
    taskWhere.sprints = { some: { id: filters.sprintId } };
  } else if (filters?.assigneeUserId) {
    // Assignee-scoped: tasks assigned to a user within the workspace
    taskWhere.assignees = { some: { id: filters.assigneeUserId } };
    taskWhere.board = { workspaceId };
  } else {
    // Board-scoped (default)
    taskWhere.boardId = boardId;
  }

  if (filters?.q) {
    taskWhere.OR = [
      { title: { contains: filters.q, mode: "insensitive" } },
      { description: { contains: filters.q, mode: "insensitive" } },
    ];
  }

  if (filters?.priorities && filters.priorities.length === 1) {
    taskWhere.priority = filters.priorities[0] as TaskPriority;
  } else if (filters?.priorities && filters.priorities.length > 1) {
    taskWhere.priority = { in: filters.priorities as TaskPriority[] };
  }

  if (filters?.tagFilters && filters.tagFilters.length === 1) {
    taskWhere.tags = { some: { name: filters.tagFilters[0] } };
  } else if (filters?.tagFilters && filters.tagFilters.length > 1) {
    taskWhere.AND = filters.tagFilters.map((name) => ({
      tags: { some: { name } },
    }));
  }

  // Only apply assignee filters when NOT in assignee-scoped mode
  if (!filters?.assigneeUserId && filters?.assigneeFilters && filters.assigneeFilters.length > 0) {
    const hasUnassigned = filters.assigneeFilters.includes("unassigned");
    const userIds = filters.assigneeFilters.filter((v) => v !== "unassigned");

    if (hasUnassigned && userIds.length > 0) {
      taskWhere.OR = [
        ...(taskWhere.OR ? (taskWhere.OR as unknown[]) : []),
        { assignees: { none: {} } },
        { assignees: { some: { id: { in: userIds } } } },
      ];
    } else if (hasUnassigned) {
      taskWhere.assignees = { none: {} };
    } else {
      taskWhere.assignees = { some: { id: { in: userIds } } };
    }
  }

  const orderBy = buildOrderBy(filters?.sorts);

  const tasks = await prisma.task.findMany({
    where: taskWhere,
    orderBy,
    skip: offset,
    take: limit,
    include: {
      author: { select: { name: true } },
      assignees: { select: { id: true, name: true, image: true } },
      tags: { select: { name: true, color: true } },
      board: { select: { id: true, name: true } },
      subtasks: { select: { id: true, status: true } },
      _count: { select: { comments: true } },
    },
  });

  // If sorting by priority, Prisma sorts alphabetically on the enum string.
  // We need to re-sort in memory using our custom priority order.
  const hasPrioritySort = filters?.sorts?.some((s) => s.field === "priority");
  if (hasPrioritySort) {
    const prioritySort = filters!.sorts!.find((s) => s.field === "priority")!;
    tasks.sort((a, b) => {
      const aOrder = PRIORITY_ORDER[a.priority] ?? 99;
      const bOrder = PRIORITY_ORDER[b.priority] ?? 99;
      return prioritySort.direction === "asc" ? aOrder - bOrder : bOrder - aOrder;
    });
  }

  return tasks.map((t) => ({
    ...t,
    boardId: t.board.id,
    commentCount: t._count.comments,
    subtaskIds: t.subtasks.map((s) => s.id),
    subtaskTotal: t.subtasks.length,
    subtaskCompleted: t.subtasks.filter((s) => s.status === "COMPLETED").length,
  }));
}

/** @deprecated Use loadColumnTasks instead */
export async function loadCompletedTasks(
  boardId: string,
  workspaceId: string,
  offset: number,
  limit: number,
  filters?: {
    q?: string;
    priorities?: string[];
    tagFilters?: string[];
    assigneeFilters?: string[];
  },
) {
  return loadColumnTasks(boardId, workspaceId, "COMPLETED", offset, limit, filters);
}

// ─── Create ─────────────────────────────────────────────────────────────────

export async function createTask(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(createTaskSchema, formData, ["assigneeIds", "tagIds", "subtaskIds"]);
  if (!parsed.success) return { error: parsed.error };
  const {
    boardId,
    title,
    description,
    status,
    priority,
    startDate,
    dueDate,
    points,
    assigneeIds,
    tagIds,
    sprintId: rawSprintId,
    parentTaskId: rawParentTaskId,
    subtaskIds,
  } = parsed.data;
  const sprintId = rawSprintId || null;
  const parentTaskId = rawParentTaskId || null;

  const board = await prisma.board.findUnique({
    where: { id: boardId },
    select: { workspaceId: true },
  });
  if (!board) return { error: "Board not found" };

  const membership = await prisma.workspaceMember.findUnique({
    where: {
      userId_workspaceId: {
        userId: session.user.id,
        workspaceId: board.workspaceId,
      },
    },
  });
  if (!membership) return { error: "Not a member" };

  // If a sprint was specified, verify it belongs to the same workspace.
  if (sprintId) {
    const sprint = await prisma.sprint.findUnique({
      where: { id: sprintId },
      select: { workspaceId: true },
    });
    if (!sprint || sprint.workspaceId !== board.workspaceId) {
      return { error: "Invalid sprint" };
    }
  }

  // Validate tags belong to the workspace
  if (tagIds.length > 0) {
    const validTagCount = await prisma.tag.count({
      where: { id: { in: tagIds }, workspaceId: board.workspaceId },
    });
    if (validTagCount !== tagIds.length) {
      return { error: "Invalid tag selection" };
    }
  }

  const relatedIds = parentTaskId ? [parentTaskId, ...subtaskIds] : subtaskIds;
  const relatedTasks =
    relatedIds.length > 0
      ? await prisma.task.findMany({
          where: { id: { in: relatedIds }, board: { workspaceId: board.workspaceId } },
          select: { id: true, title: true, boardId: true, parentTaskId: true },
        })
      : [];
  if (relatedTasks.length !== new Set(relatedIds).size || (parentTaskId && subtaskIds.includes(parentTaskId))) {
    return { error: "Invalid parent or child task" };
  }
  const adoptedSubtask = relatedTasks.find((t) => subtaskIds.includes(t.id) && t.parentTaskId);
  if (adoptedSubtask) return { error: `"${adoptedSubtask.title}" already has a parent task` };

  let ancestorId = parentTaskId;
  while (ancestorId) {
    if (subtaskIds.includes(ancestorId)) return { error: "Circular parent/child reference" };
    const ancestor: { parentTaskId: string | null } | null = await prisma.task.findUnique({
      where: { id: ancestorId },
      select: { parentTaskId: true },
    });
    ancestorId = ancestor?.parentTaskId ?? null;
  }

  let task;
  try {
    task = await prisma.task.create({
      data: {
        title: title.trim(),
        description: description?.trim() || null,
        status,
        priority,
        startDate: startDate ? new Date(startDate) : null,
        dueDate: dueDate ? new Date(dueDate) : null,
        points: points ? parseInt(points) || null : null,
        boardId,
        authorId: session.user.id,
        assignees: assigneeIds.length > 0 ? { connect: assigneeIds.map((id) => ({ id })) } : undefined,
        tags: tagIds.length > 0 ? { connect: tagIds.map((id) => ({ id })) } : undefined,
        sprints: sprintId ? { connect: { id: sprintId } } : undefined,
        parentTaskId,
        subtasks: subtaskIds.length > 0 ? { connect: subtaskIds.map((id) => ({ id })) } : undefined,
      },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  revalidatePath(`/w/${board.workspaceId}/b/${boardId}`);
  revalidatePath(`/w/${board.workspaceId}/b`);
  if (sprintId) {
    revalidatePath(`/w/${board.workspaceId}/s/${sprintId}`);
  }
  for (const related of relatedTasks) {
    revalidateTask(board.workspaceId, related.boardId, related.id);
  }

  await logActivity(task.id, session.user.id, "CREATED");

  return { success: true, newTaskId: task.id };
}

// ─── Update ─────────────────────────────────────────────────────────────────

export async function updateTask(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskSchema, formData, ["assigneeIds", "tagIds", "sprintIds"]);
  if (!parsed.success) return { error: parsed.error };
  const {
    taskId,
    title,
    description,
    status,
    priority,
    startDate,
    dueDate,
    points,
    assigneeIds,
    tagIds,
    boardId: newBoardId,
    sprintIds,
  } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  // Validate tags all belong to this task's workspace to prevent cross-workspace linking.
  if (tagIds.length > 0) {
    const validTagCount = await prisma.tag.count({
      where: { id: { in: tagIds }, workspaceId: info.workspaceId },
    });
    if (validTagCount !== tagIds.length) {
      return { error: "Invalid tag selection" };
    }
  }

  // Validate board belongs to the same workspace
  let boardId = info.task.boardId;
  if (newBoardId && newBoardId !== boardId) {
    const targetBoard = await prisma.board.findUnique({
      where: { id: newBoardId },
      select: { workspaceId: true },
    });
    if (!targetBoard || targetBoard.workspaceId !== info.workspaceId) {
      return { error: "Target board not found in this workspace" };
    }
    boardId = newBoardId;
  }

  // Validate sprints belong to the same workspace
  if (sprintIds.length > 0) {
    const validSprintCount = await prisma.sprint.count({
      where: { id: { in: sprintIds }, workspaceId: info.workspaceId },
    });
    if (validSprintCount !== sprintIds.length) {
      return { error: "Invalid sprint selection" };
    }
  }

  // Fetch old values for activity logging
  const oldTask = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      assignees: { select: { id: true } },
      sprints: { select: { id: true } },
      tags: { select: { id: true } },
    },
  });

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: {
        title: title.trim(),
        description: description?.trim() || null,
        status,
        priority,
        startDate: startDate ? new Date(startDate) : null,
        dueDate: dueDate ? new Date(dueDate) : null,
        points: points ? parseInt(points) || null : null,
        boardId,
        assignees: { set: assigneeIds.map((id) => ({ id })) },
        tags: { set: tagIds.map((id) => ({ id })) },
        sprints: { set: sprintIds.map((id) => ({ id })) },
      },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  // Log activities for changed fields
  if (oldTask) {
    const newStatus = status ?? oldTask.status;
    if (newStatus !== oldTask.status) {
      await logActivity(taskId, session.user.id, "STATUS_CHANGED", {
        field: "status",
        oldValue: oldTask.status,
        newValue: newStatus,
      });
    }

    const newPriority = priority ?? oldTask.priority;
    if (newPriority !== oldTask.priority) {
      await logActivity(taskId, session.user.id, "PRIORITY_CHANGED", {
        field: "priority",
        oldValue: oldTask.priority,
        newValue: newPriority,
      });
    }

    const oldAssigneeIds = oldTask.assignees.map((a) => a.id).sort();
    const newAssigneeIds = [...assigneeIds].sort();
    const added = newAssigneeIds.filter((id) => !oldAssigneeIds.includes(id));
    const removed = oldAssigneeIds.filter((id) => !newAssigneeIds.includes(id));
    for (const id of added) {
      await logActivity(taskId, session.user.id, "ASSIGNED", { newValue: id });
    }
    for (const id of removed) {
      await logActivity(taskId, session.user.id, "UNASSIGNED", {
        oldValue: id,
      });
    }

    if (boardId !== info.task.boardId) {
      await logActivity(taskId, session.user.id, "EDITED", {
        field: "board",
        oldValue: info.task.boardId,
        newValue: boardId,
      });
    }

    const oldSprintIds = oldTask.sprints.map((s) => s.id).sort();
    const newSprintIds = [...sprintIds].sort();
    const addedSprints = newSprintIds.filter((id) => !oldSprintIds.includes(id));
    const removedSprints = oldSprintIds.filter((id) => !newSprintIds.includes(id));
    for (const id of addedSprints) {
      await logActivity(taskId, session.user.id, "MOVED_TO_SPRINT", {
        newValue: id,
      });
    }
    for (const id of removedSprints) {
      await logActivity(taskId, session.user.id, "REMOVED_FROM_SPRINT", {
        oldValue: id,
      });
    }

    const oldTagIds = oldTask.tags.map((t) => t.id).sort();
    const newTagIds = [...tagIds].sort();
    const addedTags = newTagIds.filter((id) => !oldTagIds.includes(id));
    const removedTags = oldTagIds.filter((id) => !newTagIds.includes(id));
    for (const id of addedTags) {
      await logActivity(taskId, session.user.id, "EDITED", {
        field: "tag_added",
        newValue: id,
      });
    }
    for (const id of removedTags) {
      await logActivity(taskId, session.user.id, "EDITED", {
        field: "tag_removed",
        oldValue: id,
      });
    }

    const newPoints = points ? parseInt(points) || null : null;
    if (newPoints !== oldTask.points) {
      await logActivity(taskId, session.user.id, "EDITED", {
        field: "points",
        oldValue: oldTask.points != null ? String(oldTask.points) : null,
        newValue: newPoints != null ? String(newPoints) : null,
      });
    }

    if (title.trim() !== oldTask.title) {
      await logActivity(taskId, session.user.id, "EDITED", { field: "title" });
    }
    if ((description?.trim() || null) !== oldTask.description) {
      await logActivity(taskId, session.user.id, "EDITED", { field: "description" });
    }
  }

  // Revalidate old and new board paths
  revalidateTask(info.workspaceId, info.task.boardId, taskId);
  if (boardId !== info.task.boardId) {
    revalidateTask(info.workspaceId, boardId, taskId);
    revalidatePath(`/w/${info.workspaceId}/b`);
  }

  // Return the new boardId so the client can redirect if the board changed
  return {
    success: true,
    newBoardId: boardId !== info.task.boardId ? boardId : undefined,
  };
}

// ─── Delete ─────────────────────────────────────────────────────────────────

export async function deleteTask(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const taskId = formData.get("taskId") as string;
  if (!taskId) return { error: "Invalid request" };

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  try {
    await prisma.task.delete({ where: { id: taskId } });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  revalidatePath(`/w/${info.workspaceId}/b/${info.task.boardId}`);
  revalidatePath(`/w/${info.workspaceId}/b`);
  return { success: true };
}

// ─── Update status (drag-and-drop) ──────────────────────────────────────────

export async function updateTaskStatus(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskStatusSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId, workspaceId, status } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  const oldStatus = info.task.status;

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { status },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  if (oldStatus !== status) {
    await logActivity(taskId, session.user.id, "STATUS_CHANGED", {
      field: "status",
      oldValue: oldStatus,
      newValue: status,
    });
  }

  // Use the resolved workspace, since callers (e.g. dashboard) may not pass one.
  const wsId = workspaceId || info.workspaceId;
  revalidatePath(`/w/${wsId}/b/${info.task.boardId}`);
  revalidatePath(`/w/${wsId}/b`);
  return { success: true };
}

// ─── Update priority ────────────────────────────────────────────────────────

export async function updateTaskPriority(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskPrioritySchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId, workspaceId, priority } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  const oldPriority = info.task.priority;

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { priority },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  if (oldPriority !== priority) {
    await logActivity(taskId, session.user.id, "PRIORITY_CHANGED", {
      field: "priority",
      oldValue: oldPriority,
      newValue: priority,
    });
  }

  const wsId = workspaceId || info.workspaceId;
  revalidatePath(`/w/${wsId}/b/${info.task.boardId}`);
  revalidatePath(`/w/${wsId}/b`);
  revalidateTask(info.workspaceId, info.task.boardId, taskId);
  return { success: true };
}

// ─── Move to board ──────────────────────────────────────────────────────────

export async function moveTaskToBoard(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(moveTaskToBoardSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId, boardId: newBoardId, workspaceId } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  if (info.task.boardId === newBoardId) return { success: true };

  // Verify the target board belongs to the same workspace
  const targetBoard = await prisma.board.findUnique({
    where: { id: newBoardId },
    select: { workspaceId: true },
  });
  if (!targetBoard || targetBoard.workspaceId !== info.workspaceId) {
    return { error: "Target board not found in this workspace" };
  }

  const oldBoardId = info.task.boardId;

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { boardId: newBoardId },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  await logActivity(taskId, session.user.id, "EDITED", {
    field: "board",
    oldValue: oldBoardId,
    newValue: newBoardId,
  });

  revalidatePath(`/w/${workspaceId}/b/${oldBoardId}`);
  revalidatePath(`/w/${workspaceId}/b/${newBoardId}`);
  revalidatePath(`/w/${workspaceId}/b`);

  return { success: true, newBoardId };
}

// ─── Update due date ────────────────────────────────────────────────────────

export async function updateTaskDueDate(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskDueDateSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId, dueDate: dueDateStr } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  const dueDate = dueDateStr ? new Date(dueDateStr) : null;

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { dueDate },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  await logActivity(taskId, session.user.id, "EDITED", {
    field: "dueDate",
    oldValue: info.task.dueDate?.toISOString() ?? null,
    newValue: dueDate?.toISOString() ?? null,
  });

  revalidateTask(info.workspaceId, info.task.boardId, taskId);
  return { success: true };
}

// ─── Update both start and due date (used by timeline drag) ─────────────────

export async function updateTaskDates(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskDatesSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId, startDate: startStr, dueDate: dueStr } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  const startDate = startStr ? new Date(startStr) : null;
  const dueDate = dueStr ? new Date(dueStr) : null;

  if (startDate && dueDate && startDate.getTime() > dueDate.getTime()) {
    return { error: "Start date must be on or before due date" };
  }

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { startDate, dueDate },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  if (info.task.startDate?.getTime() !== startDate?.getTime()) {
    await logActivity(taskId, session.user.id, "EDITED", {
      field: "startDate",
      oldValue: info.task.startDate?.toISOString() ?? null,
      newValue: startDate?.toISOString() ?? null,
    });
  }
  if (info.task.dueDate?.getTime() !== dueDate?.getTime()) {
    await logActivity(taskId, session.user.id, "EDITED", {
      field: "dueDate",
      oldValue: info.task.dueDate?.toISOString() ?? null,
      newValue: dueDate?.toISOString() ?? null,
    });
  }

  revalidateTask(info.workspaceId, info.task.boardId, taskId);
  return { success: true };
}

// ─── Update title (inline edit) ─────────────────────────────────────────────

export async function updateTaskTitle(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskTitleSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId, title } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  if (title === info.task.title) return { success: true };

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { title },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  await logActivity(taskId, session.user.id, "EDITED", { field: "title" });

  revalidateTask(info.workspaceId, info.task.boardId, taskId);
  return { success: true };
}

// ─── Update points (inline edit) ────────────────────────────────────────────

export async function updateTaskPoints(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskPointsSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId, points: pointsStr } = parsed.data;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  // Same normalization as updateTask: empty / 0 clears the value.
  const points = pointsStr ? parseInt(pointsStr) || null : null;
  if (points === info.task.points) return { success: true };

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { points },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  await logActivity(taskId, session.user.id, "EDITED", {
    field: "points",
    oldValue: info.task.points != null ? String(info.task.points) : null,
    newValue: points != null ? String(points) : null,
  });

  revalidateTask(info.workspaceId, info.task.boardId, taskId);
  return { success: true };
}

// ─── Update description (inline edit) ──────────────────────────────────────

export async function updateTaskDescription(_prev: unknown, formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  const parsed = parseFormData(updateTaskDescriptionSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { taskId } = parsed.data;
  // Same normalization as updateTask: trimmed, empty clears the value.
  const description = parsed.data.description.trim() || null;

  let info;
  try {
    info = await requireTaskMembership(session.user.id, taskId);
  } catch {
    return { error: "Not authorized" };
  }

  if (description === info.task.description) return { success: true };

  try {
    await prisma.task.update({
      where: { id: taskId },
      data: { description },
    });
  } catch (err) {
    console.error(err);
    return { error: "An unexpected error occurred" };
  }

  await logActivity(taskId, session.user.id, "EDITED", { field: "description" });

  revalidateTask(info.workspaceId, info.task.boardId, taskId);
  return { success: true };
}
