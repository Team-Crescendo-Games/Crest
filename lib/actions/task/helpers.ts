import { prisma } from "@/lib/prisma";
import { TaskStatus, TaskPriority, ActivityType, NotificationType } from "@/prisma/generated/prisma/enums";
import { PRIORITY_LABELS, STATUS_LABELS, type SortOption } from "@/lib/task-enums";

export const VALID_STATUSES: TaskStatus[] = ["NOT_STARTED", "IN_PROGRESS", "IN_REVIEW", "COMPLETED"];

export const VALID_PRIORITIES: TaskPriority[] = ["NONE", "LOW", "MEDIUM", "HIGH", "URGENT"];

export async function requireTaskMembership(userId: string, taskId: string) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: { board: { select: { workspaceId: true, id: true } } },
  });
  if (!task) throw new Error("Task not found");

  const membership = await prisma.workspaceMember.findUnique({
    where: {
      userId_workspaceId: {
        userId,
        workspaceId: task.board.workspaceId,
      },
    },
  });
  if (!membership) throw new Error("Not a member");

  return { task, workspaceId: task.board.workspaceId };
}

// ─── Activity pruning ──────────────────────────────────────────────────────
// When the same user repeatedly changes the same field within a short window,
// collapse the chain into a single entry so the timeline stays useful.

const PRUNE_WINDOW_MS = 5 * 60 * 1000;

const VALUE_EDIT_FIELDS = new Set([
  "title",
  "description",
  "dueDate",
  "startDate",
  "points",
  "board",
]);

/** Value-changing activities: collapse chain, preserving oldest oldValue. */
function isValueChange(type: ActivityType, field: string | null): boolean {
  if (type === "STATUS_CHANGED" || type === "PRIORITY_CHANGED") return true;
  if (type === "EDITED" && field && VALUE_EDIT_FIELDS.has(field)) return true;
  return false;
}

/** Reference-bearing activities: only collapse exact duplicates. */
function isReferenceChange(type: ActivityType, field: string | null): boolean {
  if (
    type === "ASSIGNED" ||
    type === "UNASSIGNED" ||
    type === "MOVED_TO_SPRINT" ||
    type === "REMOVED_FROM_SPRINT"
  ) {
    return true;
  }
  if (type === "EDITED" && (field === "tag_added" || field === "tag_removed")) {
    return true;
  }
  return false;
}

export async function logActivity(
  taskId: string,
  userId: string,
  type: ActivityType,
  opts?: {
    field?: string;
    oldValue?: string | null;
    newValue?: string | null;
  },
) {
  const field = opts?.field ?? null;
  const oldValue = opts?.oldValue ?? null;
  const newValue = opts?.newValue ?? null;

  const created = await prisma.activity.create({
    data: { taskId, userId, type, field, oldValue, newValue },
  });

  const since = new Date(created.createdAt.getTime() - PRUNE_WINDOW_MS);

  if (isValueChange(type, field)) {
    // Find all same-user/same-type/same-field activities in the window
    // (excluding the one we just created), then collapse them into the new entry.
    const earlier = await prisma.activity.findMany({
      where: {
        taskId,
        userId,
        type,
        field,
        id: { not: created.id },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, oldValue: true },
    });

    if (earlier.length > 0) {
      // Inherit the oldest oldValue so the surviving entry spans the whole chain.
      await prisma.activity.update({
        where: { id: created.id },
        data: { oldValue: earlier[0].oldValue },
      });
      await prisma.activity.deleteMany({
        where: { id: { in: earlier.map((e) => e.id) } },
      });
    }
  } else if (isReferenceChange(type, field)) {
    // Only collapse exact-duplicate references (same entity).
    const dupes = await prisma.activity.findMany({
      where: {
        taskId,
        userId,
        type,
        field,
        oldValue,
        newValue,
        id: { not: created.id },
        createdAt: { gte: since },
      },
      select: { id: true },
    });

    if (dupes.length > 0) {
      await prisma.activity.deleteMany({
        where: { id: { in: dupes.map((d) => d.id) } },
      });
    }
  }

  try {
    await notifyTaskParticipants(created.id, taskId, userId, type, field, oldValue, newValue);
  } catch (err) {
    console.error("Failed to create notifications", err);
  }
}

/**
 * Everyone involved in a task (author, assignees, commenters) hears about changes to it,
 * except the person who made the change. A user who was just unassigned hears about that too.
 */
async function notifyTaskParticipants(
  activityId: string,
  taskId: string,
  actorId: string,
  type: ActivityType,
  field: string | null,
  oldValue: string | null,
  newValue: string | null,
) {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      authorId: true,
      board: { select: { workspaceId: true } },
      assignees: { select: { id: true } },
      comments: { select: { userId: true }, distinct: ["userId"] },
    },
  });
  if (!task) return;

  const participantIds = new Set([task.authorId, ...task.assignees.map((a) => a.id), ...task.comments.map((c) => c.userId)]);
  if (type === "UNASSIGNED" && oldValue) participantIds.add(oldValue);
  participantIds.delete(actorId);
  if (participantIds.size === 0) return;

  const referenceId = type === "UNASSIGNED" || field === "tag_removed" || type === "REMOVED_FROM_SPRINT" ? oldValue : newValue;
  const [actor, recipients, referenceName] = await Promise.all([
    prisma.user.findUnique({ where: { id: actorId }, select: { name: true, email: true } }),
    prisma.workspaceMember.findMany({
      where: { workspaceId: task.board.workspaceId, userId: { in: [...participantIds] } },
      select: { userId: true },
    }),
    (async () => {
      if (!referenceId) return null;
      if (type === "ASSIGNED" || type === "UNASSIGNED") {
        const user = await prisma.user.findUnique({ where: { id: referenceId }, select: { name: true, email: true } });
        return user?.name ?? user?.email ?? null;
      }
      if (type === "MOVED_TO_SPRINT" || type === "REMOVED_FROM_SPRINT") {
        return (await prisma.sprint.findUnique({ where: { id: referenceId }, select: { title: true } }))?.title ?? null;
      }
      if (type === "COMMENTED") {
        return (await prisma.comment.findUnique({ where: { id: referenceId }, select: { text: true } }))?.text ?? null;
      }
      if (field === "tag_added" || field === "tag_removed") {
        return (await prisma.tag.findUnique({ where: { id: referenceId }, select: { name: true } }))?.name ?? null;
      }
      if (field === "board") {
        return (await prisma.board.findUnique({ where: { id: referenceId }, select: { name: true } }))?.name ?? null;
      }
      return null;
    })(),
  ]);

  const actorName = actor?.name ?? actor?.email ?? "Someone";
  const assigneeIds = new Set(task.assignees.map((a) => a.id));

  const describeFor = (recipientId: string) => {
    switch (type) {
      case "CREATED":
        return assigneeIds.has(recipientId) ? "created a task and assigned you" : "created a task";
      case "STATUS_CHANGED":
        return `changed status to ${STATUS_LABELS[newValue as TaskStatus] ?? newValue}`;
      case "PRIORITY_CHANGED":
        return `set priority to ${PRIORITY_LABELS[newValue as TaskPriority] ?? newValue}`;
      case "ASSIGNED":
        return recipientId === newValue ? "assigned you" : `assigned ${referenceName ?? "someone"}`;
      case "UNASSIGNED":
        return recipientId === oldValue ? "unassigned you" : `unassigned ${referenceName ?? "someone"}`;
      case "MOVED_TO_SPRINT":
        return `added it to sprint ${referenceName ?? ""}`.trim();
      case "REMOVED_FROM_SPRINT":
        return `removed it from sprint ${referenceName ?? ""}`.trim();
      case "COMMENTED":
        return referenceName ? `commented: ${referenceName.replace(/\s+/g, " ").slice(0, 200)}` : "commented";
      case "ATTACHMENT_ADDED":
        return `attached ${newValue ?? "a file"}`;
      default:
        if (field === "title") return "renamed the task";
        if (field === "description") return "edited the description";
        if (field === "points") return newValue ? `set the estimate to ${newValue} pts` : "removed the estimate";
        if (field === "dueDate") return newValue ? `set the due date to ${new Date(newValue).toLocaleDateString()}` : "removed the due date";
        if (field === "startDate") return "changed the start date";
        if (field === "tag_added") return `added tag ${referenceName ?? ""}`.trim();
        if (field === "tag_removed") return `removed tag ${referenceName ?? ""}`.trim();
        if (field === "board") return `moved it to ${referenceName ?? "another board"}`;
        return "updated the task";
    }
  };

  const notificationType: NotificationType =
    type === "ASSIGNED" || type === "CREATED"
      ? "TASK_ASSIGNED"
      : type === "STATUS_CHANGED"
        ? "TASK_STATUS_CHANGED"
        : type === "COMMENTED"
          ? "TASK_COMMENTED"
          : "TASK_UPDATED";

  await prisma.notification.createMany({
    data: recipients.map(({ userId }) => ({
      type: type === "CREATED" && !assigneeIds.has(userId) ? "TASK_UPDATED" : notificationType,
      message: `${actorName} ${describeFor(userId)}`,
      userId,
      taskId,
      actorId,
      activityId,
    })),
  });
}

export function buildOrderBy(sorts?: SortOption[]): Record<string, string>[] {
  if (!sorts || sorts.length === 0) return [{ createdAt: "desc" }];
  const orderBy: Record<string, string>[] = sorts.map((s) => ({
    [s.field]: s.direction,
  }));
  // Always add createdAt as a tiebreaker
  orderBy.push({ createdAt: "desc" });
  return orderBy;
}
