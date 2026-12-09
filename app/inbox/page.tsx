import { Suspense } from "react";
import { getSession } from "@/lib/cached-auth";
import { prisma } from "@/lib/prisma";
import { InboxView } from "@/components/inbox/inbox-view";
import { TaskDetail } from "@/components/tasks/task-detail";
import { TaskDetailSkeleton } from "@/components/tasks/task-detail-skeleton";

const NOTIFICATION_LIMIT = 300;

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ task?: string }> }) {
  const [{ task: taskParam }, session] = await Promise.all([searchParams, getSession()]);
  const userId = session!.user!.id!;

  const notifications = await prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: NOTIFICATION_LIMIT,
    select: {
      id: true,
      type: true,
      message: true,
      isRead: true,
      createdAt: true,
      actor: { select: { id: true, name: true, image: true } },
      task: {
        select: {
          id: true,
          title: true,
          board: { select: { id: true, name: true, workspaceId: true } },
        },
      },
    },
  });

  const selectedTask = notifications.find((n) => n.task?.id === taskParam)?.task ?? null;

  return (
    <InboxView
      notifications={notifications}
      selectedTaskId={selectedTask?.id ?? null}
      taskDetail={
        selectedTask && (
          <Suspense key={selectedTask.id} fallback={<TaskDetailSkeleton />}>
            <TaskDetail
              taskId={selectedTask.id}
              workspaceId={selectedTask.board.workspaceId}
              boardId={selectedTask.board.id}
              userId={userId}
              isInline
            />
          </Suspense>
        )
      }
    />
  );
}
