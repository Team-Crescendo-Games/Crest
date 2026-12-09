"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowRightLeft,
  Inbox,
  LayoutGrid,
  LayoutList,
  ListChecks,
  Plus,
  Search,
  Timer,
  UserRound,
  Users,
} from "lucide-react";
import { CommandPalette } from "@/components/common/command-palette";
import { DashboardCreateTaskModal } from "@/components/dashboard/dashboard-create-task";
import type { TaskAction, TaskActionGroups } from "@/components/tasks/task-context-menu";
import { searchMyTasks } from "@/lib/actions/task/search";

interface PaletteWorkspace {
  id: string;
  name: string;
  boards: { id: string; name: string; isActive: boolean }[];
  sprints: { id: string; title: string; isActive: boolean }[];
}

interface PaletteSelection {
  label: string;
  buildGroups: () => TaskActionGroups;
}

const CommandPaletteContext = createContext<{
  openPalette: () => void;
  setSelection: (selection: PaletteSelection | null) => void;
} | null>(null);

export function useCommandPalette() {
  const context = useContext(CommandPaletteContext);
  if (!context) throw new Error("useCommandPalette must be used inside CommandPaletteProvider");
  return context;
}

export function CommandPaletteProvider({
  workspaces,
  currentUserId,
  children,
}: {
  workspaces: PaletteWorkspace[];
  currentUserId: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [isCreatingTask, setIsCreatingTask] = useState(false);
  const [selection, setSelection] = useState<PaletteSelection | null>(null);
  const [lastWorkspaceId, setLastWorkspaceId] = useState<string | undefined>(undefined);

  const [, urlWorkspaceId, urlBoardId] = pathname.match(/^\/w\/([^/]+)(?:\/b\/([^/]+))?/) ?? [];
  if (urlWorkspaceId && urlWorkspaceId !== lastWorkspaceId) setLastWorkspaceId(urlWorkspaceId);
  const activeWorkspace =
    workspaces.find((w) => w.id === (urlWorkspaceId ?? lastWorkspaceId)) ?? workspaces[0];

  useEffect(() => {
    const togglePalette = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      setIsOpen((wasOpen) => !wasOpen);
    };
    window.addEventListener("keydown", togglePalette);
    return () => window.removeEventListener("keydown", togglePalette);
  }, []);

  const searchTaskActions = useCallback(
    async (query: string): Promise<TaskAction[]> => {
      const tasks = await searchMyTasks(query);
      return tasks.map((task) => ({
        id: task.id,
        label: task.title,
        icon: ListChecks,
        hint: task.board.name,
        onSelect: () => router.push(`/w/${task.board.workspaceId}/b/${task.boardId}/t/${task.id}`),
      }));
    },
    [router],
  );

  const contextValue = useMemo(() => ({ openPalette: () => setIsOpen(true), setSelection }), []);

  function buildGroups(): TaskActionGroups {
    const hasManyWorkspaces = workspaces.length > 1;
    const orderedWorkspaces = activeWorkspace
      ? [activeWorkspace, ...workspaces.filter((w) => w.id !== activeWorkspace.id)]
      : workspaces;
    const buildHint = (workspaceName: string, isActive: boolean) =>
      [hasManyWorkspaces && workspaceName, !isActive && "archived"].filter(Boolean).join(" · ") || undefined;
    const navigate = (id: string, label: string, href: string, icon: TaskAction["icon"]): TaskAction => ({
      id,
      label,
      icon,
      onSelect: () => router.push(href),
    });
    const workspaceHref = activeWorkspace && `/w/${activeWorkspace.id}`;

    return [
      ...(selection?.buildGroups() ?? []),
      [
        ...(workspaces.some((w) => w.boards.some((b) => b.isActive))
          ? [{ id: "create-task", label: "Create task", icon: Plus, onSelect: () => setIsCreatingTask(true) }]
          : []),
        {
          id: "open-task",
          hint: "t:",
          label: "Open task",
          prefixes: ["t", "task"],
          icon: Search,
          searchChildren: searchTaskActions,
        },
        {
          id: "open-board",
          hint: "b:",
          label: "Open board",
          prefixes: ["b", "board"],
          icon: LayoutList,
          children: orderedWorkspaces.flatMap((w) =>
            w.boards.map((board) => ({
              id: board.id,
              label: board.name,
              hint: buildHint(w.name, board.isActive),
              onSelect: () => router.push(`/w/${w.id}/b/${board.id}`),
            })),
          ),
        },
        {
          id: "open-sprint",
          hint: "s:",
          label: "Open sprint",
          prefixes: ["s", "sprint"],
          icon: Timer,
          children: orderedWorkspaces.flatMap((w) =>
            w.sprints.map((sprint) => ({
              id: sprint.id,
              label: sprint.title,
              hint: buildHint(w.name, sprint.isActive),
              onSelect: () => router.push(`/w/${w.id}/s/${sprint.id}`),
            })),
          ),
        },
      ],
      [
        navigate("dashboard", "My Dashboard", "/", LayoutGrid),
        navigate("inbox", "Inbox", "/inbox", Inbox),
        navigate("profile", "My Profile", "/profile", UserRound),
        ...(workspaceHref
          ? [
              navigate("workspace", "Workspace Overview", workspaceHref, LayoutGrid),
              navigate("team", "Team", `${workspaceHref}/team`, Users),
              navigate("tasks", "Tasks", `${workspaceHref}/tasks`, ListChecks),
              navigate("boards", "Boards", `${workspaceHref}/b`, LayoutList),
              navigate("sprints", "Sprints", `${workspaceHref}/s`, Timer),
            ]
          : []),
        ...(hasManyWorkspaces
          ? [
              {
                id: "switch-workspace",
                label: "Switch workspace",
                icon: ArrowRightLeft,
                children: workspaces.map((w) => ({
                  id: w.id,
                  label: w.name,
                  isChecked: w.id === activeWorkspace?.id,
                  onSelect: () => router.push(`/w/${w.id}`),
                })),
              },
            ]
          : []),
      ],
    ];
  }

  return (
    <CommandPaletteContext.Provider value={contextValue}>
      {children}
      {isOpen && (
        <CommandPalette
          groups={buildGroups()}
          contextLabel={selection?.label}
          onClose={() => setIsOpen(false)}
        />
      )}
      {isCreatingTask && (
        <DashboardCreateTaskModal
          workspaces={workspaces.map((w) => ({ ...w, boards: w.boards.filter((b) => b.isActive) }))}
          defaultWorkspaceId={activeWorkspace?.id}
          defaultBoardId={activeWorkspace?.boards.find((b) => b.id === urlBoardId && b.isActive)?.id}
          currentUserId={currentUserId}
          onClose={() => setIsCreatingTask(false)}
        />
      )}
    </CommandPaletteContext.Provider>
  );
}
