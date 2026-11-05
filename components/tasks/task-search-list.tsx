"use client";

import Link from "next/link";
import { useSearchParams, usePathname } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { TaskSheetView, type SheetTask } from "./task-sheet-view";

interface Props {
  tasks: SheetTask[];
  workspaceId: string;
  page: number;
  pageSize: number;
  total: number;
  canEdit: boolean;
  /** Show the sheet's "new task" row. */
  canCreate?: boolean;
  /** Boards a new task can be created on. */
  boards?: { id: string; name: string }[];
  members: { id: string; name: string | null; email?: string | null; image?: string | null }[];
  tags: { id: string; name: string; color: string | null }[];
  sprints: { id: string; title: string }[];
}

/**
 * Workspace task list: the spreadsheet view for one server-side page of
 * results, with URL-driven pagination above and below.
 */
export function TaskSearchList({
  tasks,
  workspaceId,
  page,
  pageSize,
  total,
  canEdit,
  canCreate = false,
  boards,
  members,
  tags,
  sprints,
}: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function buildHref(p: number) {
    const params = new URLSearchParams(searchParams.toString());
    if (p <= 1) params.delete("page");
    else params.set("page", String(p));
    const qs = params.toString();
    return `${pathname}${qs ? `?${qs}` : ""}`;
  }

  if (total === 0) {
    return <p className="py-8 text-center text-xs text-fg-muted">No tasks found.</p>;
  }

  const pagination =
    totalPages > 1 ? (
      <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} buildHref={buildHref} />
    ) : null;

  return (
    <div>
      {pagination && <div className="mb-3">{pagination}</div>}
      <TaskSheetView
        // Remount per page / filter / sort so rows follow the new server order.
        key={searchParams.toString()}
        tasks={tasks}
        workspaceId={workspaceId}
        canEdit={canEdit}
        members={members}
        tags={tags}
        sprints={sprints}
        showBoard
        refreshAfterSave
        canCreate={canCreate}
        boards={boards}
      />
      {pagination && <div className="mt-3">{pagination}</div>}
    </div>
  );
}

function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  buildHref,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  buildHref: (page: number) => string;
}) {
  /** Page numbers with ellipsis for large page counts. */
  function pageNumbers(): (number | "ellipsis")[] {
    if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const pages: (number | "ellipsis")[] = [1];
    if (page > 3) pages.push("ellipsis");
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) pages.push(i);
    if (page < totalPages - 2) pages.push("ellipsis");
    pages.push(totalPages);
    return pages;
  }

  const control = (opts: {
    p: number;
    children: React.ReactNode;
    disabled?: boolean;
    isCurrent?: boolean;
    ariaLabel?: string;
    extraClass?: string;
    key?: string | number;
  }) => {
    const base = opts.isCurrent
      ? "bg-accent/15 text-accent"
      : "text-fg-muted hover:bg-bg-secondary hover:text-fg-secondary";
    const className = `min-w-[22px] cursor-pointer rounded px-1 py-0.5 text-[11px] font-medium transition-colors ${base} ${opts.extraClass ?? ""}`;
    if (opts.disabled) {
      return (
        <span key={opts.key} className={`${className} cursor-not-allowed opacity-30`} aria-label={opts.ariaLabel}>
          {opts.children}
        </span>
      );
    }
    return (
      <Link key={opts.key} href={buildHref(opts.p)} className={className} aria-label={opts.ariaLabel}>
        {opts.children}
      </Link>
    );
  };

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return (
    <div className="flex items-center justify-between">
      <p className="text-[11px] text-fg-muted">
        {start}–{end} of {total} tasks
      </p>
      <div className="flex items-center gap-1">
        {control({
          p: Math.max(1, page - 1),
          disabled: page === 1,
          ariaLabel: "Previous page",
          extraClass: "!p-1",
          children: <ChevronLeft size={13} />,
        })}
        {pageNumbers().map((p, i) =>
          p === "ellipsis" ? (
            <span key={`ellipsis-${i}`} className="px-0.5 text-[10px] text-fg-muted">
              …
            </span>
          ) : (
            control({ key: p, p, isCurrent: p === page, children: p })
          ),
        )}
        {control({
          p: Math.min(totalPages, page + 1),
          disabled: page === totalPages,
          ariaLabel: "Next page",
          extraClass: "!p-1",
          children: <ChevronRight size={13} />,
        })}
      </div>
    </div>
  );
}
