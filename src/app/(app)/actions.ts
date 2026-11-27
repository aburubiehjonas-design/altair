"use server";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, schema } from "@/lib/db/client";
import { currentSession } from "@/lib/auth/session";
import { writeAudit } from "@/lib/services/audit";

export async function switchOrganizationAction(form: FormData) {
  const s = await currentSession();
  if (!s) redirect("/login");
  const orgId = String(form.get("organizationId") ?? "");
  if (!s.orgs.some((o) => o.id === orgId)) redirect("/acces-refuse?permission=organization");
  await db.update(schema.sessions).set({ organizationId: orgId }).where(and(eq(schema.sessions.id, s.sessionId), eq(schema.sessions.userId, s.user.id)));
  await writeAudit(db, { organizationId: orgId, userId: s.user.id, action: "session.switch_organization", entityType: "organization", entityId: orgId });
  redirect("/");
}
