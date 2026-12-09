"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function setNotificationsRead(notificationIds: string[], isRead: boolean) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  await prisma.notification.updateMany({
    where: { id: { in: notificationIds }, userId: session.user.id },
    data: { isRead },
  });
  return { success: true };
}

export async function markAllNotificationsRead() {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  await prisma.notification.updateMany({
    where: { userId: session.user.id, isRead: false },
    data: { isRead: true },
  });
  return { success: true };
}

export async function deleteNotifications(notificationIds: string[]) {
  const session = await auth();
  if (!session?.user?.id) return { error: "Unauthorized" };

  await prisma.notification.deleteMany({
    where: { id: { in: notificationIds }, userId: session.user.id },
  });
  return { success: true };
}
