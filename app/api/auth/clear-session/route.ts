import { signOut } from "@/lib/auth";

/** Drops a session whose user no longer exists (e.g. after a reseed) so the proxy stops treating it as signed in. */
export async function GET() {
  await signOut({ redirectTo: "/sign-in" });
}
