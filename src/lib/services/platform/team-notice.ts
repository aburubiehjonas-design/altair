/**
 * Ce qui prévient l'équipe ALTAIR (C14-218) : un restaurant s'inscrit, demande sa fermeture, s'abonne, arrête ou annonce
 * un virement. Cloche et téléphone des administrateurs, selon leurs réglages ; jamais d'e-mail. Appelé une fois le geste
 * enregistré, et sans jamais le bloquer : un avertissement qui échoue n'annule pas une inscription.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { dispatchNotification } from "@/lib/services/core/notification-center";

type Reader = Pick<DB, "select">;

/** Administrateurs ALTAIR joignables, par société qui exploite ALTAIR. */
export async function altairAdmins(dbx: Reader): Promise<Map<string, string[]>> {
  const O = schema.organizations,
    M = schema.memberships,
    U = schema.users;
  const rows = await dbx
    .select({ org: M.organizationId, user: M.userId })
    .from(M)
    .innerJoin(U, eq(U.id, M.userId))
    .innerJoin(O, eq(O.id, M.organizationId))
    .where(and(eq(U.platformAdmin, true), isNull(U.disabledAt), eq(O.isTest, true), eq(O.isDemo, false)));
  const byOrg = new Map<string, string[]>();
  for (const r of rows) byOrg.set(r.org, [...(byOrg.get(r.org) ?? []), r.user]);
  return byOrg;
}

export type TeamNotice = {
  kind: "client_inscrit" | "client_fermeture" | "client_abonne" | "client_arret" | "client_virement";
  /** Phrase qui suit le nom du client (« Bistrot vient de s'inscrire »). */
  what: string;
  body?: string | null;
  /** Page de l'administration à ouvrir ; sans précision, la fiche du client. */
  href?: string;
};

export async function tellTeam(organizationId: string, n: TeamNotice, dbx: DB = defaultDb): Promise<void> {
  try {
    await withoutTenant(async () => {
      const O = schema.organizations;
      const [from] = await dbx
        .select({ name: O.name, test: O.isTest, demo: O.isDemo })
        .from(O)
        .where(eq(O.id, organizationId));
      // Les comptes d'essai d'ALTAIR ne sont pas des clients.
      if (!from || from.test || from.demo) return;
      for (const [org, users] of await altairAdmins(dbx))
        await dispatchNotification(dbx, org, users, {
          category: "entraide",
          kind: n.kind,
          title: `${from.name.slice(0, 120)} ${n.what}`,
          body: n.body ?? null,
          href: n.href ?? `/plateforme/${organizationId}`,
          email: false,
        });
    });
  } catch (e) {
    console.error("[clients] équipe ALTAIR non prévenue", e);
  }
}
