/**
 * « Qui est prévenu » (C07-301) : pour un restaurant, sujet par sujet, les membres qu'une alerte d'équipe joint vraiment. Chacun
 * règle ses notifications seul : rien ne disait au responsable que plus personne n'était joint pour les températures. Lecture par
 * `reglagesDeLEnvoi`, la règle même des envois.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { assertPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { viewOf } from "@/lib/modules/packs";
import { CATEGORIES } from "@/lib/notify/catalog";
import { sujetMasque } from "@/lib/services/core/alerte-permise";
import { membersWith } from "@/lib/services/core/notification-commun";
import { reglagesDeLEnvoi, type Destinataire } from "@/lib/services/core/notification-reglages";
import { requireEstablishment } from "@/lib/services/core/scope";

/** Sujets du travail de l'équipe, avec les droits (un seul suffit) de ceux que ces alertes préviennent. */
export const SUJETS_EQUIPE: readonly { code: string; droits: readonly Permission[] }[] = [
  { code: "hygiene", droits: ["haccp.manage"] },
  { code: "maintenance", droits: ["maintenance.manage", "maintenance.approve"] },
  { code: "securite_restaurant", droits: ["documents.manage", "compliance.manage"] },
  { code: "papiers", droits: ["documents.manage"] },
  { code: "planning", droits: ["clock.manage", "team.manage"] },
  { code: "absences", droits: ["team.manage"] },
  { code: "echeances_rh", droits: ["team.manage"] },
  { code: "achats", droits: ["purchases.manage", "purchases.approve"] },
  { code: "commandes", droits: ["purchases.manage"] },
  { code: "tresorerie", droits: ["bank.manage"] },
  { code: "reservations", droits: ["reservations.manage"] },
  { code: "avis", droits: ["reviews.manage"] },
  { code: "connexions", droits: ["connect.manage"] },
];

export type Joint = { id: string; name: string; telephone: boolean; email: boolean; cloche: boolean };
export type SujetEquipe = { code: string; label: string; personnes: Joint[]; joints: number };

export async function quiEstPrevenu(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<SujetEquipe[]> {
  assertPermission(ctx, "members.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const organizationId = ctx.organizationId;
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo, modulePacks: schema.organizations.modulePacks })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!org) return [];
  const vue = viewOf(org);
  const parDroits = new Map<string, Destinataire[]>();
  const res: SujetEquipe[] = [];
  for (const { code, droits } of SUJETS_EQUIPE) {
    const cat = CATEGORIES.find((c) => c.code === code)!;
    if (sujetMasque(cat, vue)) continue;
    const cle = droits.join();
    let gens = parDroits.get(cle);
    if (!gens) {
      const ids = new Set<string>();
      for (const d of droits) for (const u of await membersWith(dbx, organizationId, d, est.id)) ids.add(u);
      const U = schema.users;
      gens = ids.size
        ? await dbx
            .select({ id: U.id, email: U.email, name: U.displayName, phone: U.notificationPhone })
            .from(U)
            .where(and(inArray(U.id, [...ids]), isNull(U.disabledAt)))
            .orderBy(U.displayName)
        : [];
      parDroits.set(cle, gens);
    }
    const r = gens.length
      ? await reglagesDeLEnvoi(
          dbx,
          organizationId,
          gens,
          { category: code, title: "", emailSansTelephone: code === "planning" || code === "absences" },
          { cat, kind: code, href: null, isDemo: org.isDemo, now },
        )
      : null;
    const personnes = gens.map((p) => ({
      id: p.id,
      name: p.name,
      telephone: r!.subs.some((s) => s.userId === p.id),
      email: r!.mailByCentre && !!r!.cfg && !r!.refused.has(p.id) && r!.wantMail(p.id),
      cloche: r!.want(p.id, "in_app"),
    }));
    res.push({
      code,
      label: cat.label.split(" : ")[0]!,
      personnes,
      joints: personnes.filter((p) => p.telephone || p.email).length,
    });
  }
  return res;
}
