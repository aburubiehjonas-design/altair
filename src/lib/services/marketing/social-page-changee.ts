import { and, eq, sql } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { notify } from "@/lib/services/core/feedback";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { P, S, type Tx } from "@/lib/services/marketing/social-commun";

/** Dernière page reliée avec succès avant ce geste, lue au journal : une déconnexion efface la ligne de la connexion. */
async function pagePrecedente(tx: Tx, organizationId: string, establishmentId: string) {
  const A = schema.auditLog;
  const [r] = await tx
    .select({ id: sql<string | null>`${A.after}->>'pageId'`, name: sql<string | null>`${A.after}->>'pageName'` })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "integration"),
        eq(A.entityId, establishmentId),
        eq(A.action, "social.meta_connect"),
        sql`${A.after}->>'ok' = 'true'`,
      ),
    )
    .orderBy(sql`${A.createdAt} desc`)
    .limit(1);
  return r?.id ? { id: r.id, name: r.name } : null;
}

/**
 * Une autre page Facebook est reliée (C07-209) : ce qui était programmé pour l'ancienne partait sur la nouvelle sans que
 * personne ne le sache, et les publications automatiques continuaient seules. Tout repasse « à valider », et la validation
 * automatique est à redonner, comme pour un compte Google remplacé. À appeler avant d'écrire la nouvelle liaison au journal.
 */
export async function retenirPourAutrePage(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  page: { id: string; name: string | null },
): Promise<number> {
  const avant = await pagePrecedente(tx, ctx.organizationId, establishmentId);
  if (!avant || avant.id === page.id) return 0;
  const now = new Date();
  const nouvelle = page.name ? `« ${page.name} »` : "la nouvelle page";
  await unSeulGeste(tx, `reseaux-reglages:${establishmentId}`);
  const held = await tx
    .update(P)
    .set({
      status: "a_valider",
      approvedAt: null,
      approvedBy: null,
      lastError: `Prévue pour ${avant.name ? `la page « ${avant.name} »` : "l'ancienne page"} : validez-la pour la publier sur ${nouvelle}.`,
      updatedAt: now,
    })
    .where(
      and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId), eq(P.status, "planifie")),
    )
    .returning({ id: P.id });
  const [auto] = await tx
    .update(S)
    .set({ requireApproval: true, updatedAt: now })
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        eq(S.requireApproval, false),
      ),
    )
    .returning({ id: S.establishmentId });
  if (!held.length && !auto) return 0;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "social.page_changed_hold",
    entityType: "establishment",
    entityId: establishmentId,
    before: { pageId: avant.id, requireApproval: !auto },
    after: { pageId: page.id, requireApproval: true, posts: held.length },
  });
  if (held.length) {
    const to = (await membersWithAccess(tx, ctx.organizationId, establishmentId))
      .filter((m) => m.access && hasPermission(m.subject, "marketing.manage"))
      .map((m) => m.id);
    await notify(tx, ctx.organizationId, to, {
      kind: "social_a_valider",
      establishmentId,
      title: `Page Facebook changée : ${pluriel(held.length, "publication")} à valider`,
      body: `Prévues pour l'ancienne page, elles attendent votre accord avant de partir sur ${nouvelle}.`,
      href: `/facebook?e=${establishmentId}`,
    });
  }
  return held.length;
}
