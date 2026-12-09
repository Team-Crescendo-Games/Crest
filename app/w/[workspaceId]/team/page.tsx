import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import { Users } from "lucide-react";
import type { Prisma } from "@/prisma/generated/prisma/client";
import { TaskPriority } from "@/prisma/generated/prisma/enums";
import { hasPermission, getEffectivePermissions, Permission } from "@/lib/permissions";
import { TASK_PRIORITIES } from "@/lib/task-enums";
import { parseMulti } from "@/lib/url-helpers";
import { TaskFilters } from "@/components/tasks/task-filters";
import { BoardFilterDropdown } from "@/components/tasks/board-filter-dropdown";
import { TeamBoard, UNASSIGNED_LANE_ID } from "@/components/team/team-board";

const COMPLETED_WINDOW_DAYS = 7;

export default async function WorkspaceTeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string }>;
  searchParams: Promise<{
    q?: string;
    priority?: string;
    tag?: string;
    assignee?: string;
    board?: string;
    completed?: string;
  }>;
}) {
  const { workspaceId } = await params;
  const currentParams = await searchParams;
  const { q, priority, tag, assignee, board } = currentParams;
  const isShowingAllCompleted = currentParams.completed === "all";
  const session = await auth();
  const userId = session!.user!.id!;

  const membership = await prisma.workspaceMember.findUnique({
    where: { userId_workspaceId: { userId, workspaceId } },
    include: { role: true, workspace: { select: { name: true, createdById: true } } },
  });
  if (!membership) notFound();

  const effectivePerms = getEffectivePermissions(membership.role.permissions, userId, membership.workspace.createdById);
  const priorities = parseMulti(priority).filter((p) => (TASK_PRIORITIES as readonly string[]).includes(p));
  const tagFilters = parseMulti(tag);
  const assigneeFilters = parseMulti(assignee);
  const boardFilters = parseMulti(board);

  const completedSince = new Date();
  completedSince.setDate(completedSince.getDate() - COMPLETED_WINDOW_DAYS);

  const taskFilters: Prisma.TaskWhereInput[] = tagFilters.map((name) => ({ tags: { some: { name } } }));
  if (!isShowingAllCompleted) {
    taskFilters.push({
      OR: [{ status: { not: "COMPLETED" } }, { status: "COMPLETED", updatedAt: { gte: completedSince } }],
    });
  }
  if (q) {
    taskFilters.push({
      OR: [{ title: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }],
    });
  }
  if (priorities.length > 0) taskFilters.push({ priority: { in: priorities as TaskPriority[] } });
  if (boardFilters.length > 0) taskFilters.push({ boardId: { in: boardFilters } });

  const [tasks, members, boards, sprints, tags] = await Promise.all([
    prisma.task.findMany({
      where: { board: { workspaceId }, AND: taskFilters },
      orderBy: { updatedAt: "desc" },
      include: {
        assignees: { select: { id: true, name: true, image: true } },
        tags: { select: { name: true, color: true } },
        board: { select: { id: true, name: true } },
        subtasks: { select: { id: true, status: true } },
        _count: { select: { comments: true } },
      },
    }),
    prisma.workspaceMember.findMany({
      where: { workspaceId },
      select: { id: true, user: { select: { id: true, name: true, email: true, image: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.board.findMany({
      where: { workspaceId, isActive: true },
      select: { id: true, name: true },
      orderBy: { displayOrder: "asc" },
    }),
    prisma.sprint.findMany({
      where: { workspaceId, isActive: true },
      select: { id: true, title: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.tag.findMany({
      where: { workspaceId },
      select: { id: true, name: true, color: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const isLaneShown = (laneId: string) => assigneeFilters.length === 0 || assigneeFilters.includes(laneId);
  const hasUnassignedTasks = tasks.some((t) => t.assignees.length === 0);

  const lanes = [
    ...members
      .filter((m) => isLaneShown(m.user.id))
      .sort((a, b) => Number(b.user.id === userId) - Number(a.user.id === userId))
      .map((m) => ({
        id: m.user.id,
        memberId: m.id,
        name: m.user.name ?? m.user.email ?? "Unknown",
        image: m.user.image,
        isCurrentUser: m.user.id === userId,
      })),
    ...(hasUnassignedTasks && isLaneShown(UNASSIGNED_LANE_ID) ? [{ id: UNASSIGNED_LANE_ID, name: "No assignee" }] : []),
  ];

  const toggledParams = new URLSearchParams(
    Object.entries(currentParams).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
  if (isShowingAllCompleted) toggledParams.delete("completed");
  else toggledParams.set("completed", "all");
  const toggledQuery = toggledParams.toString();

  const openTaskCount = tasks.filter((t) => t.status !== "COMPLETED").length;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex items-center gap-2">
        <Users size={16} className="text-accent" />
        <h1 className="font-mono text-lg font-semibold text-fg-primary">
          Team in <span className="text-accent">{membership.workspace.name}</span>
        </h1>
      </div>
      <p className="mt-1 text-xs text-fg-muted">
        {members.length} member{members.length !== 1 && "s"} · {openTaskCount} open task{openTaskCount !== 1 && "s"}
      </p>

      <div className="mt-6">
        <TaskFilters
          tags={tags}
          assignees={members.map((m) => m.user)}
          currentQ={q}
          currentPriorities={priorities}
          currentTags={tagFilters}
          currentAssignees={assigneeFilters}
          extraParams={{
            board: boardFilters.length > 0 ? boardFilters.join(",") : undefined,
            completed: isShowingAllCompleted ? "all" : undefined,
          }}
          extraControls={<BoardFilterDropdown boards={boards} currentBoards={boardFilters} />}
        />
      </div>

      <div className="mt-2">
        <TeamBoard
          lanes={lanes}
          tasks={tasks.map((t) => ({
            ...t,
            boardId: t.board.id,
            commentCount: t._count.comments,
            subtaskIds: t.subtasks.map((s) => s.id),
            subtaskTotal: t.subtasks.length,
            subtaskCompleted: t.subtasks.filter((s) => s.status === "COMPLETED").length,
          }))}
          workspaceId={workspaceId}
          canCreate={hasPermission(effectivePerms, Permission.CREATE_CONTENT) && boards.length > 0}
          boards={boards}
          sprints={sprints}
          members={members.map((m) => m.user)}
          tags={tags}
          isShowingAllCompleted={isShowingAllCompleted}
          completedToggleHref={`/w/${workspaceId}/team${toggledQuery ? `?${toggledQuery}` : ""}`}
        />
      </div>
    </div>
  );
}
