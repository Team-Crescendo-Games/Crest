"use client";

import { useCallback, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  CircleDashed,
  Copy,
  ExternalLink,
  Hash,
  Link,
  MoveRight,
  SignalHigh,
  Tag,
  Trash2,
  Triangle,
  Type,
  UserRound,
} from "lucide-react";
import {
  deleteTask,
  moveTaskToBoard,
  updateTaskAssignees,
  updateTaskPoints,
  updateTaskPriority,
  updateTaskStatus,
  updateTaskTags,
} from "@/lib/actions/task";
import {
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  STATUS_COLORS,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from "@/lib/task-enums";
import type { TaskCardData } from "@/lib/types/task";
import type { TaskAction, TaskActionGroups } from "./task-context-menu";

type FormAction = (prev: unknown, formData: FormData) => Promise<{ error?: string }>;

const ESTIMATE_OPTIONS = [1, 2, 3, 5, 8, 13];

export function useTaskCardActions({
  workspaceId,
  members,
  tags,
  boards,
  onTaskChange,
  onTaskRemove,
}: {
  workspaceId: string;
  members?: { id: string; name: string | null; image?: string | null }[];
  tags?: { id: string; name: string; color: string | null }[];
  boards?: { id: string; name: string }[];
  onTaskChange: (taskId: string, patch: Partial<TaskCardData>) => void;
  onTaskRemove: (taskId: string) => void;
}): (tasks: TaskCardData[]) => TaskActionGroups {
  const router = useRouter();
  const [, startTransition] = useTransition();

  return useCallback(
    (tasks: TaskCardData[]) => {
      const isBulk = tasks.length > 1;

      const submit = (action: FormAction, requests: Record<string, string | string[]>[]) =>
        startTransition(async () => {
          const results = await Promise.all(
            requests.map((fields) => {
              const formData = new FormData();
              for (const [key, value] of Object.entries(fields)) {
                for (const item of [value].flat()) formData.append(key, item);
              }
              return action(null, formData);
            }),
          );
          if (results.some((result) => result?.error)) router.refresh();
        });

      const resolveWorkspaceId = (task: TaskCardData) => task.workspaceId || task.board?.workspaceId || workspaceId;

      const statusActions: TaskAction[] = TASK_STATUSES.map((status) => ({
        id: `status:${status}`,
        label: STATUS_LABELS[status],
        color: STATUS_COLORS[status],
        isChecked: tasks.every((task) => task.status === status),
        onSelect: () => {
          const changed = tasks.filter((task) => task.status !== status);
          changed.forEach((task) => onTaskChange(task.id, { status }));
          submit(
            updateTaskStatus,
            changed.map((task) => ({ taskId: task.id, workspaceId: resolveWorkspaceId(task), status })),
          );
        },
      }));

      const priorityActions: TaskAction[] = TASK_PRIORITIES.map((priority) => ({
        id: `priority:${priority}`,
        label: PRIORITY_LABELS[priority],
        color: PRIORITY_COLORS[priority],
        isChecked: tasks.every((task) => task.priority === priority),
        onSelect: () => {
          const changed = tasks.filter((task) => task.priority !== priority);
          changed.forEach((task) => onTaskChange(task.id, { priority }));
          submit(
            updateTaskPriority,
            changed.map((task) => ({ taskId: task.id, workspaceId: resolveWorkspaceId(task), priority })),
          );
        },
      }));

      const assignTo = (member: { id: string; name: string | null; image?: string | null } | null) => {
        const assignees = member ? [{ id: member.id, name: member.name, image: member.image }] : [];
        const changed = tasks.filter(
          (task) => task.assignees.map((a) => a.id).join() !== assignees.map((a) => a.id).join(),
        );
        changed.forEach((task) => onTaskChange(task.id, { assignees }));
        submit(
          updateTaskAssignees,
          changed.map((task) => ({ taskId: task.id, assigneeIds: assignees.map((a) => a.id) })),
        );
      };

      const assigneeActions: TaskAction[] = members?.length
        ? [
            {
              id: "assignee:none",
              label: "No assignee",
              isChecked: tasks.every((task) => task.assignees.length === 0),
              onSelect: () => assignTo(null),
            },
            ...members.map((member) => ({
              id: `assignee:${member.id}`,
              label: member.name ?? "Unnamed",
              isChecked: tasks.every((task) => task.assignees.length === 1 && task.assignees[0].id === member.id),
              onSelect: () => assignTo(member),
            })),
          ]
        : [];

      const tagIdsByName = new Map((tags ?? []).map((tag) => [tag.name, tag.id]));
      const tagActions: TaskAction[] = (tags ?? []).map((tag) => {
        const isTaggedOnAll = tasks.every((task) => task.tags?.some((t) => t.name === tag.name));
        return {
          id: `tag:${tag.id}`,
          label: tag.name,
          color: tag.color ?? "#6B7280",
          isChecked: isTaggedOnAll,
          onSelect: () => {
            const changed = tasks
              .filter((task) => isTaggedOnAll || !task.tags?.some((t) => t.name === tag.name))
              .map((task) => ({
                taskId: task.id,
                tags: isTaggedOnAll
                  ? (task.tags ?? []).filter((t) => t.name !== tag.name)
                  : [...(task.tags ?? []), { name: tag.name, color: tag.color }],
              }));
            changed.forEach(({ taskId, tags }) => onTaskChange(taskId, { tags }));
            submit(
              updateTaskTags,
              changed.map(({ taskId, tags }) => ({
                taskId,
                tagIds: tags.flatMap((t) => tagIdsByName.get(t.name) ?? []),
              })),
            );
          },
        };
      });

      const estimateActions: TaskAction[] = [null, ...ESTIMATE_OPTIONS].map((points) => ({
        id: `estimate:${points ?? "none"}`,
        label: points == null ? "No estimate" : `${points} ${points === 1 ? "point" : "points"}`,
        isChecked: tasks.every((task) => (task.points ?? null) === points),
        onSelect: () => {
          const changed = tasks.filter((task) => (task.points ?? null) !== points);
          changed.forEach((task) => onTaskChange(task.id, { points }));
          submit(
            updateTaskPoints,
            changed.map((task) => ({ taskId: task.id, points: points == null ? "" : String(points) })),
          );
        },
      }));

      const boardActions: TaskAction[] = (boards ?? []).map((board) => {
        const resolveBoardId = (task: TaskCardData) => task.board?.id ?? task.boardId;
        return {
          id: `board:${board.id}`,
          label: board.name,
          isChecked: tasks.every((task) => resolveBoardId(task) === board.id),
          onSelect: () => {
            const changed = tasks.filter((task) => resolveBoardId(task) !== board.id);
            changed.forEach((task) =>
              onTaskChange(task.id, {
                boardId: board.id,
                board: { id: board.id, name: board.name, workspaceId: resolveWorkspaceId(task) },
              }),
            );
            submit(
              moveTaskToBoard,
              changed.map((task) => ({ taskId: task.id, boardId: board.id, workspaceId: resolveWorkspaceId(task) })),
            );
          },
        };
      });

      const copyLines = (lines: string[]) => navigator.clipboard.writeText(lines.join("\n"));

      const propertyActions: TaskAction[] = [
        {
          id: "assignee",
          label: "Assignee",
          commandLabel: "Assign to...",
          icon: UserRound,
          children: assigneeActions,
        },
        {
          id: "status",
          label: "Status",
          commandLabel: "Change status...",
          icon: CircleDashed,
          children: statusActions,
        },
        {
          id: "priority",
          label: "Priority",
          commandLabel: "Set priority...",
          icon: SignalHigh,
          children: priorityActions,
        },
        { id: "tags", label: "Tags", commandLabel: "Change tags...", icon: Tag, children: tagActions },
        {
          id: "estimate",
          label: "Estimate",
          commandLabel: "Set estimate...",
          icon: Triangle,
          children: estimateActions,
        },
        {
          id: "board",
          label: "Board",
          commandLabel: "Move to board...",
          icon: MoveRight,
          children: boardActions,
        },
      ];

      return [
        propertyActions.filter((action) => action.children!.length > 0),
        [
          ...(isBulk
            ? []
            : [
                {
                  id: "open-new-tab",
                  label: "Open in new tab",
                  icon: ExternalLink,
                  onSelect: () => window.open(`/t/${tasks[0].id}`, "_blank", "noopener"),
                },
              ]),
          {
            id: "copy",
            label: "Copy",
            commandLabel: "Copy...",
            icon: Copy,
            children: [
              {
                id: "copy:link",
                label: isBulk ? "Links" : "Link",
                commandLabel: isBulk ? "Copy links" : "Copy link",
                icon: Link,
                onSelect: () => copyLines(tasks.map((task) => `${window.location.origin}/t/${task.id}`)),
              },
              {
                id: "copy:title",
                label: isBulk ? "Titles" : "Title",
                commandLabel: isBulk ? "Copy titles" : "Copy title",
                icon: Type,
                onSelect: () => copyLines(tasks.map((task) => task.title)),
              },
              {
                id: "copy:id",
                label: isBulk ? "IDs" : "ID",
                commandLabel: isBulk ? "Copy IDs" : "Copy ID",
                icon: Hash,
                onSelect: () => copyLines(tasks.map((task) => task.id)),
              },
            ],
          },
        ],
        [
          {
            id: "delete",
            label: isBulk ? `Delete ${tasks.length} tasks` : "Delete",
            icon: Trash2,
            isDanger: true,
            onSelect: () => {
              if (!window.confirm(isBulk ? `Delete ${tasks.length} tasks?` : `Delete "${tasks[0].title}"?`)) return;
              tasks.forEach((task) => onTaskRemove(task.id));
              submit(
                deleteTask,
                tasks.map((task) => ({ taskId: task.id })),
              );
            },
          },
        ],
      ];
    },
    [workspaceId, members, tags, boards, onTaskChange, onTaskRemove, router],
  );
}
