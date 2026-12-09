import { auth } from "@/lib/auth";
import { TaskDetail } from "@/components/tasks/task-detail";

export default async function TaskDetailPage({
  params,
}: {
  params: Promise<{ workspaceId: string; boardId: string; taskId: string }>;
}) {
  const { workspaceId, boardId, taskId } = await params;
  const session = await auth();

  return <TaskDetail taskId={taskId} workspaceId={workspaceId} boardId={boardId} userId={session!.user!.id!} />;
}
