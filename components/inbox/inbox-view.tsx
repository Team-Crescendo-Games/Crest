"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import {
  Bell,
  Check,
  CheckCheck,
  CircleDot,
  Inbox,
  ListFilter,
  Mail,
  MailOpen,
  MessageSquare,
  Pencil,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { deleteNotifications, markAllNotificationsRead, setNotificationsRead } from "@/lib/actions/notification";
import type { NotificationType } from "@/prisma/generated/prisma/enums";
import { Tooltip } from "@/components/common/tooltip";
import { UserAvatar } from "@/components/common/user-avatar";
import { TaskContextMenu, type TaskActionGroups } from "@/components/tasks/task-context-menu";
import { TaskDetailSkeleton } from "@/components/tasks/task-detail-skeleton";

export interface InboxNotification {
  id: string;
  type: NotificationType;
  message: string;
  isRead: boolean;
  createdAt: Date;
  actor: { id: string; name: string | null; image: string | null } | null;
  task: {
    id: string;
    title: string;
    board: { id: string; name: string; workspaceId: string };
  } | null;
}

interface NotificationGroup {
  key: string;
  task: InboxNotification["task"];
  latest: InboxNotification;
  notifications: InboxNotification[];
  unreadIds: string[];
}

const TYPE_ICONS: Record<NotificationType, typeof Bell> = {
  TASK_ASSIGNED: UserPlus,
  TASK_STATUS_CHANGED: CircleDot,
  TASK_COMMENTED: MessageSquare,
  TASK_UPDATED: Pencil,
  WORKSPACE_INVITATION: Mail,
};

function formatRelativeTime(date: Date) {
  const minutes = Math.floor((Date.now() - new Date(date).getTime()) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

export function InboxView({
  notifications,
  selectedTaskId,
  taskDetail,
}: {
  notifications: InboxNotification[];
  selectedTaskId: string | null;
  taskDetail: ReactNode;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [items, setItems] = useState(notifications);
  const [syncedNotifications, setSyncedNotifications] = useState(notifications);
  if (notifications !== syncedNotifications) {
    setSyncedNotifications(notifications);
    setItems(notifications);
  }
  const [selectedKey, setSelectedKey] = useState<string | null>(selectedTaskId);
  const [syncedTaskId, setSyncedTaskId] = useState(selectedTaskId);
  if (selectedTaskId !== syncedTaskId) {
    setSyncedTaskId(selectedTaskId);
    if (selectedTaskId) setSelectedKey(selectedTaskId);
  }
  const [isShowingUnreadOnly, setIsShowingUnreadOnly] = useState(false);
  const [checkedKeys, setCheckedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; keys: string[] } | null>(null);
  const listRef = useRef<HTMLElement>(null);

  const groups = useMemo(() => {
    const byKey = new Map<string, InboxNotification[]>();
    for (const n of items) {
      const key = n.task?.id ?? n.id;
      byKey.set(key, [...(byKey.get(key) ?? []), n]);
    }
    return [...byKey.entries()].map(
      ([key, group]): NotificationGroup => ({
        key,
        task: group[0].task,
        latest: group[0],
        notifications: group,
        unreadIds: group.filter((n) => !n.isRead).map((n) => n.id),
      }),
    );
  }, [items]);

  const visibleGroups = groups.filter(
    (g) => !isShowingUnreadOnly || g.unreadIds.length > 0 || g.key === selectedKey || checkedKeys.has(g.key),
  );
  const checkedGroups = visibleGroups.filter((g) => checkedKeys.has(g.key));
  const selected = groups.find((g) => g.key === selectedKey) ?? null;
  const unreadCount = items.filter((n) => !n.isRead).length;

  function updateReadState(ids: string[], isRead: boolean) {
    if (ids.length === 0) return;
    setItems((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, isRead } : n)));
    startTransition(async () => {
      await setNotificationsRead(ids, isRead);
      router.refresh();
    });
  }

  function selectGroup(group: NotificationGroup | null) {
    setSelectedKey(group?.key ?? null);
    router.replace(group?.task ? `/inbox?task=${group.task.id}` : "/inbox", { scroll: false });
    if (group) updateReadState(group.unreadIds, true);
  }

  function markGroupsRead(targets: NotificationGroup[]) {
    updateReadState(targets.flatMap((g) => g.unreadIds), true);
  }

  function markGroupsUnread(targets: NotificationGroup[]) {
    updateReadState(
      targets.filter((g) => g.latest.isRead).map((g) => g.latest.id),
      false,
    );
  }

  function deleteGroups(targets: NotificationGroup[]) {
    const ids = new Set(targets.flatMap((g) => g.notifications.map((n) => n.id)));
    setItems((prev) => prev.filter((n) => !ids.has(n.id)));
    setCheckedKeys(new Set());
    if (targets.some((g) => g.key === selectedKey)) {
      setSelectedKey(null);
      router.replace("/inbox", { scroll: false });
    }
    startTransition(async () => {
      await deleteNotifications([...ids]);
      router.refresh();
    });
  }

  function markEverythingRead() {
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    startTransition(async () => {
      await markAllNotificationsRead();
      router.refresh();
    });
  }

  function toggleChecked(key: string) {
    setCheckedKeys((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
    setAnchorKey(key);
  }

  function checkRangeTo(key: string) {
    const from = visibleGroups.findIndex((g) => g.key === (anchorKey ?? selectedKey));
    const to = visibleGroups.findIndex((g) => g.key === key);
    if (from === -1) return toggleChecked(key);
    const [start, end] = from < to ? [from, to] : [to, from];
    setCheckedKeys(new Set(visibleGroups.slice(start, end + 1).map((g) => g.key)));
  }

  function buildActions(targets: NotificationGroup[]): TaskActionGroups {
    const count = targets.length > 1 ? ` (${targets.length})` : "";
    return [
      [
        ...(targets.some((g) => g.unreadIds.length > 0)
          ? [{ id: "read", label: `Mark as read${count}`, icon: MailOpen, onSelect: () => markGroupsRead(targets) }]
          : []),
        ...(targets.some((g) => g.latest.isRead)
          ? [{ id: "unread", label: `Mark as unread${count}`, icon: Mail, onSelect: () => markGroupsUnread(targets) }]
          : []),
      ],
      [{ id: "delete", label: `Delete${count}`, icon: Trash2, isDanger: true, onSelect: () => deleteGroups(targets) }],
    ];
  }

  useEffect(() => {
    if (checkedKeys.size === 0) return;
    const clearOnOutsidePointer = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!listRef.current?.contains(target) && !target.closest("[data-task-context-menu]")) {
        setCheckedKeys(new Set());
      }
    };
    document.addEventListener("pointerdown", clearOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", clearOnOutsidePointer);
  }, [checkedKeys.size]);

  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        e.defaultPrevented ||
        e.altKey ||
        target.isContentEditable ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.closest("[data-inbox-detail]")
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "a") {
        e.preventDefault();
        setCheckedKeys(new Set(visibleGroups.map((g) => g.key)));
        return;
      }
      if (e.metaKey || e.ctrlKey) return;

      const index = visibleGroups.findIndex((g) => g.key === selectedKey);
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        const next = visibleGroups[Math.min(visibleGroups.length - 1, index + 1)];
        if (next) selectGroup(next);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        const previous = visibleGroups[Math.max(0, index - 1)];
        if (previous) selectGroup(previous);
      } else if (e.key === "x" && selectedKey) {
        toggleChecked(selectedKey);
      } else if (e.key === "Escape") {
        if (checkedKeys.size > 0) setCheckedKeys(new Set());
        else selectGroup(null);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  });

  const headerButtonClass =
    "cursor-pointer rounded p-1.5 text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-primary disabled:cursor-default disabled:opacity-40";

  return (
    <div className="-m-8 flex h-screen">
      <section ref={listRef} className="flex w-[380px] shrink-0 flex-col border-r border-border">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
          {checkedGroups.length > 0 ? (
            <>
              <Tooltip label="Clear selection">
                <button
                  type="button"
                  onClick={() => setCheckedKeys(new Set())}
                  aria-label="Clear selection"
                  className={`-ml-1.5 ${headerButtonClass}`}
                >
                  <X size={14} />
                </button>
              </Tooltip>
              <span className="text-xs text-fg-primary">{checkedGroups.length} selected</span>
              <div className="ml-auto flex items-center gap-0.5">
                <Tooltip label="Mark as read">
                  <button
                    type="button"
                    onClick={() => markGroupsRead(checkedGroups)}
                    disabled={!checkedGroups.some((g) => g.unreadIds.length > 0)}
                    aria-label="Mark as read"
                    className={headerButtonClass}
                  >
                    <MailOpen size={14} />
                  </button>
                </Tooltip>
                <Tooltip label="Mark as unread">
                  <button
                    type="button"
                    onClick={() => markGroupsUnread(checkedGroups)}
                    disabled={!checkedGroups.some((g) => g.latest.isRead)}
                    aria-label="Mark as unread"
                    className={headerButtonClass}
                  >
                    <Mail size={14} />
                  </button>
                </Tooltip>
                <Tooltip label="Delete" variant="danger">
                  <button
                    type="button"
                    onClick={() => deleteGroups(checkedGroups)}
                    aria-label="Delete"
                    className="cursor-pointer rounded p-1.5 text-fg-muted transition-colors hover:bg-red-500/10 hover:text-red-500"
                  >
                    <Trash2 size={14} />
                  </button>
                </Tooltip>
              </div>
            </>
          ) : (
            <>
              <h1 className="text-sm font-medium text-fg-primary">Inbox</h1>
              {unreadCount > 0 && <span className="font-mono text-[11px] text-fg-muted">{unreadCount}</span>}
              <div className="ml-auto flex items-center gap-0.5">
                <Tooltip label={isShowingUnreadOnly ? "Show all" : "Show unread only"}>
                  <button
                    type="button"
                    onClick={() => setIsShowingUnreadOnly((prev) => !prev)}
                    aria-label={isShowingUnreadOnly ? "Show all" : "Show unread only"}
                    className={`cursor-pointer rounded p-1.5 transition-colors hover:bg-bg-secondary ${
                      isShowingUnreadOnly ? "text-accent" : "text-fg-muted hover:text-fg-primary"
                    }`}
                  >
                    <ListFilter size={14} />
                  </button>
                </Tooltip>
                <Tooltip label="Mark all as read">
                  <button
                    type="button"
                    onClick={markEverythingRead}
                    disabled={unreadCount === 0}
                    aria-label="Mark all as read"
                    className={headerButtonClass}
                  >
                    <CheckCheck size={14} />
                  </button>
                </Tooltip>
              </div>
            </>
          )}
        </header>

        <ul className="flex-1 divide-y divide-border/60 overflow-y-auto px-1.5">
          {visibleGroups.map((group) => {
            const isUnread = group.unreadIds.length > 0;
            const isChecked = checkedKeys.has(group.key);
            const isActive = isChecked || group.key === selectedKey;
            const TypeIcon = TYPE_ICONS[group.latest.type];
            return (
              <li key={group.key} className="py-1">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    if (e.shiftKey) e.preventDefault();
                  }}
                  onClick={(e) => {
                    if (e.shiftKey) return checkRangeTo(group.key);
                    if (e.metaKey || e.ctrlKey) return toggleChecked(group.key);
                    setCheckedKeys(new Set());
                    setAnchorKey(group.key);
                    selectGroup(group);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ x: e.clientX, y: e.clientY, keys: isChecked ? [...checkedKeys] : [group.key] });
                  }}
                  className={`group flex w-full cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors ${
                    isChecked || menu?.keys.includes(group.key)
                      ? "bg-accent/10"
                      : group.key === selectedKey
                        ? "bg-bg-secondary"
                        : "hover:bg-bg-secondary/60"
                  }`}
                >
                  <span
                    role="checkbox"
                    aria-checked={isChecked}
                    aria-label="Select notification"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.shiftKey) checkRangeTo(group.key);
                      else toggleChecked(group.key);
                    }}
                    className={`-mr-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all ${
                      isChecked
                        ? "border-accent bg-accent text-bg-primary"
                        : "border-border text-transparent hover:border-accent/60"
                    } ${checkedKeys.size > 0 ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                  >
                    <Check size={11} strokeWidth={3} />
                  </span>
                  <span className="relative shrink-0">
                    {group.latest.actor ? (
                      <UserAvatar name={group.latest.actor.name} image={group.latest.actor.image} size={30} />
                    ) : (
                      <span className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-bg-secondary text-fg-muted">
                        <Bell size={13} />
                      </span>
                    )}
                    <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-bg-elevated text-fg-muted ring-1 ring-border">
                      <TypeIcon size={8} />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-xs ${
                        isActive ? "font-semibold text-fg-primary" : isUnread ? "font-medium text-fg-primary" : "text-fg-secondary"
                      }`}
                    >
                      {group.task?.title ?? "Notification"}
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span
                        className={`min-w-0 flex-1 truncate text-[11px] ${
                          isActive ? "font-medium text-fg-primary" : isUnread ? "text-fg-secondary" : "text-fg-muted"
                        }`}
                      >
                        {group.latest.message}
                      </span>
                      {isUnread && <span aria-label="Unread" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                      <span
                        suppressHydrationWarning
                        className={`shrink-0 text-[11px] ${isActive ? "text-fg-secondary" : "text-fg-muted"}`}
                      >
                        {formatRelativeTime(group.latest.createdAt)}
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {visibleGroups.length === 0 && (
            <p className="px-3 py-10 text-center text-xs text-fg-muted">
              {isShowingUnreadOnly ? "No unread notifications." : "No notifications yet."}
            </p>
          )}
        </ul>
      </section>

      <section className="flex min-w-0 flex-1 flex-col">
        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-fg-muted">
            <Inbox size={56} strokeWidth={1} />
            <p className="text-xs">No notification selected</p>
          </div>
        ) : (
          <>
            <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-6">
              <span className="min-w-0 truncate text-xs text-fg-muted">
                {selected.task ? selected.task.board.name : "Notification"}
              </span>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateReadState([selected.latest.id], false)}
                  className="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-[11px] text-fg-muted transition-colors hover:bg-bg-secondary hover:text-fg-primary"
                >
                  <Mail size={12} />
                  Mark as unread
                </button>
                <button
                  type="button"
                  onClick={() => deleteGroups([selected])}
                  className="flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-[11px] text-fg-muted transition-colors hover:bg-red-500/10 hover:text-red-500"
                >
                  <Trash2 size={12} />
                  Delete
                </button>
              </div>
            </header>

            <div data-inbox-detail className="flex-1 overflow-y-auto px-10 py-8">
              {selected.task ? (
                selected.task.id === selectedTaskId ? (
                  taskDetail
                ) : (
                  <div className="mx-auto max-w-3xl">
                    <TaskDetailSkeleton />
                  </div>
                )
              ) : (
                <ol className="mx-auto max-w-2xl space-y-3">
                  {selected.notifications.map((n) => (
                    <li key={n.id} className="flex items-start gap-2.5">
                      {n.actor ? (
                        <UserAvatar name={n.actor.name} image={n.actor.image} size={20} />
                      ) : (
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-fg-muted">
                          <Bell size={10} />
                        </span>
                      )}
                      <p className="min-w-0 flex-1 text-xs text-fg-secondary">{n.message}</p>
                      <span
                        suppressHydrationWarning
                        className="shrink-0 text-[11px] text-fg-muted"
                        title={new Date(n.createdAt).toLocaleString()}
                      >
                        {formatRelativeTime(n.createdAt)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </section>

      {menu && (
        <TaskContextMenu
          groups={buildActions(groups.filter((g) => menu.keys.includes(g.key)))}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
