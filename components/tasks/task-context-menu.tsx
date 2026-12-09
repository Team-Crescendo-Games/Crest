"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import type { TaskCardData } from "@/lib/types/task";

export interface TaskAction {
  id: string;
  label: string;
  commandLabel?: string;
  hint?: string;
  prefixes?: string[];
  icon?: LucideIcon;
  color?: string;
  isChecked?: boolean;
  isDanger?: boolean;
  onSelect?: () => void;
  children?: TaskAction[];
  searchChildren?: (query: string) => Promise<TaskAction[]>;
}

export type TaskActionGroups = TaskAction[][];

export type TaskActionBuilder = (task: TaskCardData) => TaskActionGroups;

const VIEWPORT_MARGIN = 8;
const SUBMENU_WIDTH = 224;

export function TaskContextMenu({
  groups,
  x,
  y,
  onClose,
}: {
  groups: TaskActionGroups;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = x + width > window.innerWidth - VIEWPORT_MARGIN ? Math.max(VIEWPORT_MARGIN, x - width) : x;
    const top = Math.max(VIEWPORT_MARGIN, Math.min(y, window.innerHeight - height - VIEWPORT_MARGIN));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = "visible";
  }, [x, y]);

  useEffect(() => {
    const closeOnOutsidePointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    document.addEventListener("keydown", closeOnEscape, true);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
      document.removeEventListener("keydown", closeOnEscape, true);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      data-task-context-menu
      className="fixed z-50"
      style={{ left: x, top: y, visibility: "hidden" }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <ActionPanel groups={groups} onClose={onClose} isNested={false} />
    </div>,
    document.body,
  );
}

function ActionPanel({
  groups,
  onClose,
  isNested,
}: {
  groups: TaskActionGroups;
  onClose: () => void;
  isNested: boolean;
}) {
  const [submenu, setSubmenu] = useState<{ id: string; opensLeft: boolean } | null>(null);

  return (
    <div
      role="menu"
      className={`min-w-48 rounded-md border border-border bg-bg-elevated p-1 shadow-lg ${
        isNested ? "max-h-72 overflow-y-auto" : ""
      }`}
    >
      {groups
        .filter((group) => group.length > 0)
        .map((group, groupIndex) => (
          <div key={groupIndex} className={groupIndex > 0 ? "mt-1 border-t border-border pt-1" : ""}>
            {group.map((action) => {
              const Icon = action.icon;
              const isOpen = submenu?.id === action.id;
              return (
                <div
                  key={action.id}
                  className="relative"
                  onMouseEnter={(e) => {
                    const { right } = e.currentTarget.getBoundingClientRect();
                    setSubmenu(
                      action.children ? { id: action.id, opensLeft: right + SUBMENU_WIDTH > window.innerWidth } : null,
                    );
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (action.children) return;
                      onClose();
                      action.onSelect?.();
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                      action.isDanger ? "text-red-500 hover:bg-red-500/10" : "text-fg-secondary hover:bg-bg-secondary"
                    } ${isOpen ? "bg-bg-secondary" : ""}`}
                  >
                    {Icon && <Icon size={13} className="shrink-0" />}
                    {action.color && (
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: action.color }} />
                    )}
                    <span className="flex-1 truncate">{action.label}</span>
                    {action.isChecked && <Check size={12} className="shrink-0 text-accent" />}
                    {action.children && <ChevronRight size={12} className="shrink-0 text-fg-muted" />}
                  </button>
                  {isOpen && action.children && (
                    <div className={`absolute -top-1 ${submenu.opensLeft ? "right-full pr-1" : "left-full pl-1"}`}>
                      <ActionPanel groups={[action.children]} onClose={onClose} isNested />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}
