import { NextResponse } from "next/server";
import { updateTask } from "@/lib/actions/task";

/**
 * PATCH /api/tasks/[taskId]
 * Saves the task detail view. A route handler rather than a server action so the
 * write can be sent with `keepalive` while the page is closing or navigating away.
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/tasks/[taskId]">) {
  const { taskId } = await ctx.params;
  const formData = await request.formData();
  formData.set("taskId", taskId);

  const result = await updateTask(null, formData);
  if (result?.error) {
    const status = result.error === "Unauthorized" ? 401 : result.error === "Not authorized" ? 403 : 400;
    return NextResponse.json(result, { status });
  }
  return NextResponse.json(result);
}
