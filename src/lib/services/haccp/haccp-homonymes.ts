import { and, eq, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { cleNom } from "@/lib/format/sans-accent";
import { HaccpError } from "@/lib/haccp/errors";
import { isUuid } from "@/lib/services/haccp/haccp-routines-commun";
import { requireEstablishment } from "@/lib/services/core/scope";

/**
 * Doublons à l'ajout à la main (tour 160), comme les équipements (C07-178) : deux « Sonde cuisine » ne se distinguent plus dans
 * le registre, et un poste de nettoyage ajouté deux fois est demandé deux fois chaque jour. Seulement parmi ce qui est en
 * service, et seulement à l'ajout ou au retour (« Remettre », « Réactiver ») : l'import, les plans types et les modifications
 * gardent leurs noms.
 */
type Ajout =
  | { quoi: "thermometre" | "zone" | "liste" | "methode"; establishmentId: string; name: string }
  | { quoi: "poste"; zoneId: string; frequency: string; name: string };

async function memesNoms(ctx: AccessContext, a: Ajout, dbx: DB): Promise<{ name: string }[]> {
  const org = ctx.organizationId;
  if (a.quoi === "poste") {
    const T = schema.cleaningTasks,
      Z = schema.cleaningZones;
    const [zone] = await dbx
      .select({ establishmentId: Z.establishmentId })
      .from(Z)
      .where(and(eq(Z.id, a.zoneId), eq(Z.organizationId, org)));
    if (!zone) throw new HaccpError("Zone introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, zone.establishmentId, dbx);
    const rows = await dbx
      .select({ name: T.name, frequency: T.frequency })
      .from(T)
      .where(and(eq(T.organizationId, org), eq(T.zoneId, a.zoneId), isNull(T.archivedAt)));
    // Le même four chaque jour et à fond chaque semaine : deux postes voulus.
    return rows.filter((r) => r.frequency === a.frequency);
  }
  await requireEstablishment(ctx, a.establishmentId, dbx);
  const t = {
    thermometre: schema.haccpThermometers,
    zone: schema.cleaningZones,
    liste: schema.checklistTemplates,
    methode: schema.coolingMethods,
  }[a.quoi];
  return dbx
    .select({ name: t.name })
    .from(t)
    .where(and(eq(t.organizationId, org), eq(t.establishmentId, a.establishmentId), isNull(t.archivedAt)));
}

/** `retour` : ce qui a été retiré revient, alors qu'un autre du même nom a été ajouté entre-temps (C11-167). */
export async function refuserHomonyme(
  ctx: AccessContext,
  a: Ajout,
  dbx: DB = defaultDb,
  retour = false,
): Promise<void> {
  assertPermission(ctx, "haccp.manage");
  const cle = cleNom(a.name);
  // Nom vide ou identifiant abîmé : l'enregistrement qui suit le refuse déjà, avec sa phrase.
  if (!cle || !isUuid(a.quoi === "poste" ? a.zoneId : a.establishmentId)) return;
  const deja = (await memesNoms(ctx, a, dbx)).find((r) => cleNom(r.name) === cle);
  if (!deja) return;
  const ou = a.quoi === "poste" ? " dans cette zone, à la même fréquence" : "";
  throw new HaccpError(
    retour
      ? `« ${deja.name} » a été ajouté de nouveau${ou} et sert déjà : retirez-le d'abord pour remettre l'ancien.`
      : `« ${deja.name} » existe déjà${ou} : donnez un autre nom, par exemple « ${deja.name} 2 ».`,
  );
}
