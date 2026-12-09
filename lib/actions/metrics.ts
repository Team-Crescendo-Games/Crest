"use server";

import { prisma } from "@/lib/prisma";

/**
 * Returns tag distribution for all tasks assigned to a user.
 *
 * Each task-tag pair adds 1 point to that tag. The result includes
 * the tag name, color, count, and percentage of total.
 */
export async function getTasksByTag(
  userId: string,
): Promise<{ name: string; color: string; count: number; percent: number }[]> {
  // Get all tasks assigned to this user that have at least one tag
  const tasks = await prisma.task.findMany({
    where: {
      assignees: { some: { id: userId } },
      tags: { some: {} },
    },
    select: {
      tags: { select: { name: true, color: true } },
    },
  });

  // Accumulate counts per tag
  const tagMap = new Map<string, { color: string; count: number }>();
  let total = 0;

  for (const task of tasks) {
    for (const tag of task.tags) {
      const existing = tagMap.get(tag.name);
      if (existing) {
        existing.count += 1;
      } else {
        tagMap.set(tag.name, { color: tag.color ?? "#6B7280", count: 1 });
      }
      total += 1;
    }
  }

  // Convert to sorted array with percentages
  const result = Array.from(tagMap.entries())
    .map(([name, { color, count }]) => ({
      name,
      color,
      count,
      percent: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return result;
}
