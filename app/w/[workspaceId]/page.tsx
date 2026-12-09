import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import Link from "next/link";
import {
  LayoutGrid,
  LayoutList,
  Timer,
  Tag,
  Shield,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Users,
  Mail,
  ClipboardList,
} from "lucide-react";
import { hasPermission, getEffectivePermissions, Permission } from "@/lib/permissions";
import { getLeaveWarning } from "@/lib/actions/workspace";
import { UserAvatar } from "@/components/common/user-avatar";
import { InviteSection } from "@/components/team/invite-section";
import { ApplicationList } from "@/components/team/application-list";
import { LeaveWorkspaceButton } from "@/components/team/leave-button";
import { MemberRoleSelect } from "@/components/team/member-role-select";
import { TransferOwnership } from "@/components/team/transfer-ownership";
import { TagManager } from "@/components/workspace/tag-manager";
import { RoleManager } from "@/components/workspace/role-manager";
import { CreateBoardModal } from "@/components/workspaces/create-board-modal";
import { CreateSprintModal } from "@/components/workspaces/create-sprint-modal";
import { WorkspaceSettingsModal } from "@/components/workspaces/workspace-settings-modal";

const SPRINTS_PER_PAGE = 5;

interface Props {
  params: Promise<{ workspaceId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function WorkspaceOverviewPage({ params, searchParams }: Props) {
  const { workspaceId } = await params;
  const { sprintPage } = await searchParams;
  const currentSprintPage = Math.max(1, parseInt(String(sprintPage ?? "1"), 10) || 1);
  const session = await auth();
  const userId = session!.user!.id!;

  const membership = await prisma.workspaceMember.findUnique({
    where: { userId_workspaceId: { userId, workspaceId } },
    include: {
      role: true,
      workspace: {
        include: {
          boards: {
            orderBy: { displayOrder: "asc" },
            include: { _count: { select: { tasks: true } } },
          },
          tags: { orderBy: { name: "asc" } },
          roles: {
            orderBy: { name: "asc" },
            include: { _count: { select: { members: true } } },
          },
          _count: { select: { members: true } },
        },
      },
    },
  });

  if (!membership) notFound();

  const { workspace } = membership;

  const effectivePerms = getEffectivePermissions(membership.role.permissions, userId, workspace.createdById);
  const canManage = hasPermission(effectivePerms, Permission.MANAGE_WORKSPACE);
  const canInvite = hasPermission(effectivePerms, Permission.INVITE_MEMBERS);
  const canManageApps = hasPermission(effectivePerms, Permission.MANAGE_APPLICATIONS);
  const canManageRoles = hasPermission(effectivePerms, Permission.MANAGE_ROLES);

  const [sprints, totalSprints, members, applications, invitations, leaveWarning] = await Promise.all([
    prisma.sprint.findMany({
      where: { workspaceId },
      orderBy: [{ isActive: "desc" }, { startDate: "desc" }, { createdAt: "desc" }],
      include: { _count: { select: { tasks: true } } },
      skip: (currentSprintPage - 1) * SPRINTS_PER_PAGE,
      take: SPRINTS_PER_PAGE,
    }),
    prisma.sprint.count({ where: { workspaceId } }),
    prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: {
        user: { select: { id: true, name: true, email: true, image: true } },
        role: { select: { id: true, name: true, color: true } },
      },
      orderBy: { joinedAt: "asc" },
    }),
    canManageApps
      ? prisma.workspaceApplication.findMany({
          where: { workspaceId, status: "PENDING" },
          include: { user: { select: { id: true, name: true, email: true } } },
          orderBy: { createdAt: "desc" },
        })
      : [],
    canInvite
      ? prisma.workspaceInvitation.findMany({
          where: { workspaceId },
          include: { createdBy: { select: { name: true } } },
          orderBy: { createdAt: "desc" },
          take: 20,
        })
      : [],
    getLeaveWarning(workspaceId),
  ]);

  const totalSprintPages = Math.max(1, Math.ceil(totalSprints / SPRINTS_PER_PAGE));

  const JOIN_POLICY_LABELS = {
    INVITE_ONLY: "Invite Only",
    APPLY_TO_JOIN: "Apply to Join",
    OPEN: "Open",
  };

  return (
    <div className="mx-auto max-w-6xl">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2">
          <LayoutGrid size={16} className="text-accent" />
          <h1 className="font-mono text-lg font-semibold text-fg-primary">
            Overview of <span className="text-accent">{workspace.name}</span>
          </h1>
        </div>
        <WorkspaceSettingsModal workspace={workspace} canManage={canManage} />
      </div>
      {workspace.description && <p className="mt-1 text-xs text-fg-muted">{workspace.description}</p>}
      <div className="mt-1 flex items-center gap-3 text-[11px] text-fg-muted">
        <span>
          {workspace._count.members} member
          {workspace._count.members !== 1 && "s"}
        </span>
        <span className="text-border">·</span>
        <span>{JOIN_POLICY_LABELS[workspace.joinPolicy]}</span>
        <span className="text-border">·</span>
        <span className="flex items-center gap-1">
          <Calendar size={10} />
          {workspace.createdAt.toLocaleDateString()}
        </span>
      </div>

      {/* Boards */}
      <section className="mt-8">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-mono text-sm font-medium text-fg-primary">
            <LayoutList size={14} className="text-accent" />
            Boards
          </h2>
          <CreateBoardModal workspaceId={workspaceId} />
        </div>
        {workspace.boards.length === 0 ? (
          <p className="mt-4 text-xs text-fg-muted">No boards yet. Create one to start organizing tasks.</p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {workspace.boards.map(
              (board) =>
                board.isActive && (
                  <Link
                    key={board.id}
                    href={`/w/${workspaceId}/b/${board.id}`}
                    className="group rounded-md border border-accent-subtle/25 bg-accent-subtle/5 p-4 backdrop-blur-sm transition-all duration-200 ease-out hover:border-accent/40 hover:bg-accent-subtle/10 hover:scale-[1.015]"
                  >
                    <h3 className="font-mono text-sm font-medium text-fg-primary transition-colors group-hover:text-accent">
                      {board.name}
                    </h3>
                    {board.description && (
                      <p className="mt-1 text-xs text-fg-muted line-clamp-2">{board.description}</p>
                    )}
                    <p className="mt-2 text-[11px] text-fg-muted">
                      {board._count.tasks} task{board._count.tasks !== 1 && "s"}
                    </p>
                  </Link>
                ),
            )}
          </div>
        )}
      </section>

      {/* Sprints */}
      <section className="mt-8">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-mono text-sm font-medium text-fg-primary">
            <Timer size={14} className="text-accent" />
            Sprints
            {totalSprints > 0 && <span className="text-[11px] font-normal text-fg-muted">({totalSprints})</span>}
          </h2>
          <CreateSprintModal workspaceId={workspaceId} />
        </div>
        {sprints.length === 0 && currentSprintPage === 1 ? (
          <p className="mt-4 text-xs text-fg-muted">
            No sprints yet. Create one to organize tasks into time-based cycles.
          </p>
        ) : (
          <>
            <div className="mt-3 space-y-2">
              {sprints.map((sprint) => (
                <Link
                  key={sprint.id}
                  href={`/w/${workspaceId}/s/${sprint.id}`}
                  className="group flex items-center justify-between rounded-md border border-border bg-bg-secondary/50 px-4 py-3 backdrop-blur-sm transition-all duration-200 ease-out hover:border-fg-muted/30 hover:bg-bg-secondary hover:scale-[1.005]"
                >
                  <div>
                    <p className="font-mono text-sm font-medium text-fg-primary transition-colors group-hover:text-accent">
                      {sprint.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-fg-muted">
                      {sprint._count.tasks} task
                      {sprint._count.tasks !== 1 && "s"}
                      {sprint.startDate && sprint.endDate && (
                        <>
                          {" · "}
                          {new Date(sprint.startDate).toLocaleDateString()} –{" "}
                          {new Date(sprint.endDate).toLocaleDateString()}
                        </>
                      )}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      sprint.isActive ? "bg-accent/10 text-accent" : "bg-bg-secondary text-fg-muted"
                    }`}
                  >
                    {sprint.isActive ? "Active" : "Closed"}
                  </span>
                </Link>
              ))}
            </div>
            {totalSprintPages > 1 && (
              <div className="mt-3 flex items-center justify-between">
                <p className="text-[11px] text-fg-muted">
                  Page {currentSprintPage} of {totalSprintPages}
                </p>
                <div className="flex items-center gap-1.5">
                  {currentSprintPage > 1 ? (
                    <Link
                      href={`/w/${workspaceId}?sprintPage=${currentSprintPage - 1}`}
                      className="flex items-center gap-1 rounded-md bg-bg-secondary px-2.5 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:text-fg-primary"
                    >
                      <ChevronLeft size={12} />
                      Prev
                    </Link>
                  ) : (
                    <span className="flex items-center gap-1 rounded-md bg-bg-secondary px-2.5 py-1 text-[11px] font-medium text-fg-muted/50 cursor-not-allowed">
                      <ChevronLeft size={12} />
                      Prev
                    </span>
                  )}
                  {currentSprintPage < totalSprintPages ? (
                    <Link
                      href={`/w/${workspaceId}?sprintPage=${currentSprintPage + 1}`}
                      className="flex items-center gap-1 rounded-md bg-bg-secondary px-2.5 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:text-fg-primary"
                    >
                      Next
                      <ChevronRight size={12} />
                    </Link>
                  ) : (
                    <span className="flex items-center gap-1 rounded-md bg-bg-secondary px-2.5 py-1 text-[11px] font-medium text-fg-muted/50 cursor-not-allowed">
                      Next
                      <ChevronRight size={12} />
                    </span>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <section className="mt-8">
        <h2 className="flex items-center gap-2 font-mono text-sm font-medium text-fg-primary">
          <Users size={14} className="text-accent" />
          Members
          <span className="text-[11px] font-normal text-fg-muted">({members.length})</span>
        </h2>
        <div className="mt-3 space-y-2">
          {members.map((member) => (
            <div
              key={member.id}
              className="flex items-center justify-between card-panel transition-all duration-200 ease-out hover:scale-[1.005]"
            >
              <Link
                href={`/w/${workspaceId}/team/${member.id}`}
                className="flex items-center gap-3 transition-opacity hover:opacity-80"
              >
                <UserAvatar name={member.user.name} image={member.user.image} size={32} />
                <div>
                  <p className="text-xs font-medium text-fg-primary">
                    {member.user.name}
                    {member.user.id === userId && <span className="ml-1.5 text-[11px] text-fg-muted">(you)</span>}
                  </p>
                  <p className="text-[11px] text-fg-muted">{member.user.email}</p>
                </div>
              </Link>
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-fg-muted">Joined {member.joinedAt.toLocaleDateString()}</span>
                {workspace.createdById === member.user.id ? (
                  <span
                    className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
                    style={{ borderColor: "#f0a46840", color: "#f0a468" }}
                  >
                    Owner
                  </span>
                ) : (
                  <MemberRoleSelect
                    memberId={member.id}
                    currentRoleId={member.role.id}
                    roles={workspace.roles
                      .filter((r) => r.name !== "Owner")
                      .map((r) => ({ id: r.id, name: r.name, color: r.color }))}
                    workspaceId={workspaceId}
                    canManage={canManageRoles}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {canInvite && (
        <section className="mt-8">
          <h2 className="flex items-center gap-2 font-mono text-sm font-medium text-fg-primary">
            <Mail size={14} className="text-accent" />
            Invitations
          </h2>
          <div className="mt-3">
            <InviteSection
              workspaceId={workspaceId}
              invitations={invitations.map((inv) => ({
                id: inv.id,
                createdByName: inv.createdBy.name ?? "Unknown",
                createdAt: inv.createdAt,
                expiresAt: inv.expiresAt,
                isExpired: inv.expiresAt < new Date(),
              }))}
            />
          </div>
        </section>
      )}

      {canManageApps && applications.length > 0 && (
        <section className="mt-8">
          <h2 className="flex items-center gap-2 font-mono text-sm font-medium text-fg-primary">
            <ClipboardList size={14} className="text-accent" />
            Pending Applications
            <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[11px] font-medium text-accent">
              {applications.length}
            </span>
          </h2>
          <div className="mt-3">
            <ApplicationList
              applications={applications.map((app) => ({
                id: app.id,
                message: app.message,
                createdAt: app.createdAt,
                user: app.user,
              }))}
            />
          </div>
        </section>
      )}

      {/* Tags & Roles side-by-side */}
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        {/* Tags */}
        <section>
          <h2 className="flex items-center gap-2 font-mono text-sm font-medium text-fg-primary">
            <Tag size={14} className="text-accent" />
            Tags
          </h2>
          <div className="mt-3">
            <TagManager
              tags={workspace.tags}
              workspaceId={workspaceId}
              canCreate={hasPermission(effectivePerms, Permission.CREATE_CONTENT)}
              canEdit={hasPermission(effectivePerms, Permission.EDIT_CONTENT)}
              canDelete={hasPermission(effectivePerms, Permission.DELETE_CONTENT)}
            />
          </div>
        </section>

        {/* Roles */}
        <section>
          <h2 className="flex items-center gap-2 font-mono text-sm font-medium text-fg-primary">
            <Shield size={14} className="text-accent" />
            Roles
          </h2>
          <div className="mt-3">
            <RoleManager
              roles={workspace.roles}
              workspaceId={workspaceId}
              canManage={hasPermission(effectivePerms, Permission.MANAGE_ROLES)}
            />
          </div>
        </section>
      </div>

      {workspace.createdById === userId && members.length > 1 && (
        <section className="mt-10 border-t border-border pt-6">
          <TransferOwnership
            workspaceId={workspaceId}
            members={members.filter((m) => m.user.id !== userId).map((m) => m.user)}
          />
        </section>
      )}

      <section className="mt-10 border-t border-border pt-6">
        <LeaveWorkspaceButton workspaceId={workspaceId} leaveWarning={leaveWarning} />
      </section>
    </div>
  );
}
