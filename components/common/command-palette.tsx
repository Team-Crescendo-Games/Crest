"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight } from "lucide-react";
import type { TaskAction, TaskActionGroups } from "@/components/tasks/task-context-menu";

interface PaletteItem {
  action: TaskAction;
  parent?: TaskAction;
  isGroupStart?: boolean;
}

export function CommandPalette({
  groups,
  contextLabel,
  placeholder = "Type a command or search...",
  onClose,
}: {
  groups: TaskActionGroups;
  contextLabel?: string;
  placeholder?: string;
  onClose: () => void;
}) {
  const [pathIds, setPathIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [searchResult, setSearchResult] = useState<{ actionId: string; query: string; actions: TaskAction[] } | null>(
    null,
  );
  const listRef = useRef<HTMLDivElement>(null);

  const visibleGroups = groups.filter((group) => group.length > 0);
  const rootActions = visibleGroups.flat();
  const current = pathIds.reduce<TaskAction | undefined>(
    (parent, id) => (parent ? parent.children : rootActions)?.find((action) => action.id === id),
    undefined,
  );

  const needle = query.trim().toLowerCase();
  const search = current?.searchChildren;
  const searchActionId = current?.id;
  const isSearching = !!search && (searchResult?.actionId !== searchActionId || searchResult?.query !== needle);
  const isMatch = (action: TaskAction) => (action.commandLabel ?? action.label).toLowerCase().includes(needle);
  const items: PaletteItem[] = search
    ? (searchResult && searchResult.actionId === searchActionId ? searchResult.actions : []).map((action) => ({ action }))
    : current
      ? (current.children ?? []).filter(isMatch).map((action) => ({ action }))
      : needle
        ? rootActions.flatMap((action) => [
            ...(isMatch(action) ? [{ action }] : []),
            ...(action.children ?? []).filter(isMatch).map((child) => ({ action: child, parent: action })),
          ])
        : visibleGroups.flatMap((group, groupIndex) =>
            group.map((action, index) => ({ action, isGroupStart: groupIndex > 0 && index === 0 })),
          );

  const clampedIndex = Math.min(activeIndex, Math.max(items.length - 1, 0));

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${clampedIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [clampedIndex]);

  useEffect(() => {
    if (!search || !searchActionId) return;
    let isCancelled = false;
    const timer = setTimeout(async () => {
      const actions = await search(needle).catch(() => []);
      if (!isCancelled) setSearchResult({ actionId: searchActionId, query: needle, actions });
    }, 150);
    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [search, searchActionId, needle]);

  const navigateTo = (ids: string[], nextQuery = "") => {
    setPathIds(ids);
    setQuery(nextQuery);
    setActiveIndex(0);
  };

  const runItem = ({ action, parent }: PaletteItem) => {
    if (action.children || action.searchChildren) {
      return navigateTo([...(parent ? [parent.id] : pathIds), action.id]);
    }
    onClose();
    action.onSelect?.();
  };

  const changeQuery = (value: string) => {
    const prefixMatch = pathIds.length === 0 ? value.match(/^(\w+):\s*(.*)$/) : null;
    const scope = prefixMatch && rootActions.find((action) => action.prefixes?.includes(prefixMatch[1].toLowerCase()));
    if (scope) return navigateTo([scope.id], prefixMatch[2]);
    setQuery(value);
    setActiveIndex(0);
  };

  return createPortal(
    <div
      data-task-context-menu
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[14vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[60vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-bg-elevated shadow-2xl">
        {(contextLabel || current) && (
          <div className="flex items-center gap-1.5 px-4 pt-3">
            {contextLabel && (
              <span className="rounded-md bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-secondary">
                {contextLabel}
              </span>
            )}
            {current && (
              <span className="rounded-md bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-secondary">
                {current.label}
              </span>
            )}
          </div>
        )}
        <input
          autoFocus
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActiveIndex((clampedIndex + step + items.length) % Math.max(items.length, 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (items[clampedIndex]) runItem(items[clampedIndex]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (pathIds.length > 0) navigateTo(pathIds.slice(0, -1));
              else onClose();
            } else if (e.key === "Backspace" && query === "" && pathIds.length > 0) {
              e.preventDefault();
              navigateTo(pathIds.slice(0, -1));
            }
          }}
          placeholder={current ? (current.commandLabel ?? current.label) : placeholder}
          className="w-full bg-transparent px-4 py-3 text-sm text-fg-primary outline-none placeholder:text-fg-muted"
        />
        <div ref={listRef} role="listbox" className="overflow-y-auto border-t border-border p-1.5">
          {items.length === 0 && (
            <p className="px-3 py-6 text-center text-xs text-fg-muted">
              {isSearching ? "Searching..." : "No matching commands"}
            </p>
          )}
          {items.map((item, index) => {
            const { action, parent, isGroupStart } = item;
            const Icon = action.icon ?? parent?.icon;
            const isActive = index === clampedIndex;
            return (
              <Fragment key={`${parent?.id ?? ""}/${action.id}`}>
                {isGroupStart && <div className="mx-2 my-1.5 border-t border-border" />}
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-index={index}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => runItem(item)}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                    isActive ? "bg-bg-secondary" : ""
                  } ${action.isDanger ? "text-red-500" : "text-fg-primary"}`}
                >
                  {action.color ? (
                    <span className="flex w-4 justify-center">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: action.color }} />
                    </span>
                  ) : (
                    Icon && <Icon size={16} className="shrink-0 text-fg-muted" />
                  )}
                  <span className="flex-1 truncate">
                    {parent && <span className="text-fg-muted">{parent.label}: </span>}
                    {action.commandLabel ?? action.label}
                  </span>
                  {action.hint && <span className="shrink-0 font-mono text-[11px] text-fg-muted">{action.hint}</span>}
                  {action.isChecked && <Check size={14} className="shrink-0 text-accent" />}
                  {(action.children || action.searchChildren) && (
                    <ChevronRight size={14} className="shrink-0 text-fg-muted" />
                  )}
                </button>
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
