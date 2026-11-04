import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getPresignedDownloadUrl } from "@/lib/s3";

/** How long browsers may reuse an avatar before asking again. */
const AVATAR_MAX_AGE = 5 * 60; // 5 min

/**
 * Presigned URLs are signed against the start of the current 5-minute window,
 * so every request in that window gets the *same* S3 URL (cacheable by the
 * browser). Expiry is 3 windows from the window start, so the URL is still
 * valid for at least 10 minutes after any request — comfortably longer than
 * AVATAR_MAX_AGE, so a cached redirect never points at an expired URL.
 */
const SIGNING_WINDOW_MS = AVATAR_MAX_AGE * 1000;
const PRESIGN_EXPIRES_IN = AVATAR_MAX_AGE * 3; // 15 min

const CACHE_CONTROL = `private, max-age=${AVATAR_MAX_AGE}`;

/**
 * GET /api/profile-picture/[userId]
 * Redirects to a presigned S3 URL for the user's profile picture.
 * Requires authentication.
 *
 * Both the redirect and the S3 image are browser-cacheable for 5 minutes.
 * Clients should use `avatarProxyUrl()`, which appends `?v=<filename>` so a new
 * upload changes the URL and bypasses any cached copy.
 */
export async function GET(_: Request, ctx: RouteContext<"/api/profile-picture/[userId]">) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { userId } = await ctx.params;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { image: true },
    });

    if (!user?.image) {
      return NextResponse.json({ error: "No profile picture" }, { status: 404 });
    }

    const windowStart = new Date(Math.floor(Date.now() / SIGNING_WINDOW_MS) * SIGNING_WINDOW_MS);
    const url = await getPresignedDownloadUrl(user.image, PRESIGN_EXPIRES_IN, {
      signingDate: windowStart,
      responseCacheControl: CACHE_CONTROL,
    });

    const res = NextResponse.redirect(url);
    res.headers.set("Cache-Control", CACHE_CONTROL);
    return res;
  } catch (e) {
    console.error("[profile-picture] GET error:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status: 500 });
  }
}
