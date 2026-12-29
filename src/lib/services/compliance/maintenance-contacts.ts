/**
 * Panne, « Qui appeler » (C06-130) : le dépanneur se trouve souvent déjà ailleurs dans ALTAIR (devis validé, dernier passage,
 * annuaire de l'établissement). Rien n'est inventé : sans numéro connu, la page le dit.
 */
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { companyKey, formatPhone, tradeOf, tradesForEquipment } from "@/lib/administratif/directory";
import { isPremises } from "@/lib/maintenance/rules";
import { requireEstablishment } from "@/lib/services/core/scope";

export interface RepairContact {
  name: string;
  phone: string | null;
  /** D'où vient ce nom, en clair. */
  why: string;
}
const PREMISES_TRADES = ["plomberie", "electricite", "serrurerie"] as const;
const keyOf = (name: string) => companyKey(name) || name.trim().toLowerCase();

/**
 * Anciens noms des sociétés renommées dans l'annuaire, avec leur nom d'aujourd'hui (C06-387). Un nom que porte encore un autre
 * contact n'est pas un ancien nom. L'appelant a vérifié les droits.
 */
export async function formerCompanyNames(organizationId: string, establishmentId: string, dbx: DB) {
  const C = schema.directoryContacts,
    G = schema.auditLog;
  const rows = await dbx
    .select({ name: C.name, old: sql<string | null>`${G.before}->>'name'` })
    .from(C)
    .leftJoin(
      G,
      and(
        eq(G.organizationId, organizationId),
        eq(G.action, "directory_contact.update"),
        eq(G.entityId, sql`${C.id}::text`),
      ),
    )
    .where(and(eq(C.organizationId, organizationId), eq(C.establishmentId, establishmentId), isNull(C.archivedAt)))
    .orderBy(asc(G.chainSeq));
  const today = new Set(rows.map((r) => keyOf(r.name)));
  return new Map(rows.flatMap((r) => (r.old && !today.has(keyOf(r.old)) ? [[keyOf(r.old), r.name] as const] : [])));
}
const digits = (phone: string) => (formatPhone(phone) ?? phone).replace(/\D/g, "");
const fr = (iso: string) => iso.split("-").reverse().join("/");

export async function whoToCall(
  ctx: AccessContext,
  issue: {
    establishmentId: string;
    equipmentId: string;
    equipmentKind: string;
    equipmentName: string;
    servicePartner: string | null;
    servicePhone: string | null;
  },
  /** Réparateur du devis validé, seulement pour qui voit les devis. */
  validatedRepairer: string | null = null,
  dbx: DB = defaultDb,
): Promise<RepairContact[]> {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, issue.establishmentId, dbx);
  const C = schema.directoryContacts,
    V = schema.maintenanceInterventions;
  const [contacts, visits, former] = await Promise.all([
    dbx
      .select({ name: C.name, phone: C.phone, trade: C.trade })
      .from(C)
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          eq(C.establishmentId, issue.establishmentId),
          isNull(C.archivedAt),
          isNotNull(C.phone),
        ),
      )
      .orderBy(desc(C.urgent), asc(C.name)),
    dbx
      .select({ name: V.provider, on: V.performedOn })
      .from(V)
      .where(
        and(
          eq(V.organizationId, ctx.organizationId),
          eq(V.equipmentId, issue.equipmentId),
          isNull(V.cancelledAt),
          isNotNull(V.provider),
        ),
      )
      .orderBy(desc(V.performedOn), desc(V.createdAt))
      .limit(1),
    formerCompanyNames(ctx.organizationId, issue.establishmentId, dbx),
  ]);
  // Société renommée dans l'annuaire : la fiche et les anciens passages gardent l'ancien nom, son numéro ne se trouvait plus.
  const now = (name: string) => former.get(keyOf(name)) ?? name;
  const was = (name: string) => (former.has(keyOf(name)) ? `, notée « ${name} »` : "");
  const out: RepairContact[] = [];
  const add = (name: string, phone: string | null, why: string) => {
    if (out.some((x) => keyOf(x.name) === keyOf(name))) return;
    const known = phone ?? contacts.find((c) => keyOf(c.name) === keyOf(name))?.phone ?? null;
    out.push({ name, phone: formatPhone(known) ?? known, why });
  };
  const { servicePartner, servicePhone: phone } = issue;
  const partner = servicePartner && now(servicePartner);
  if (validatedRepairer) {
    const repairer = now(validatedRepairer);
    const same = partner && keyOf(partner) === keyOf(repairer);
    add(repairer, same ? phone : null, `Devis validé${was(validatedRepairer)}`);
  }
  if (partner || phone) add(partner ?? "Dépanneur", phone, `Dépanneur de l'équipement${was(servicePartner ?? "")}`);
  // Numéro changé dans l'annuaire, pas sur la fiche de l'équipement : la panne ne donnait que l'ancien (C06-381).
  const listed = partner && phone ? contacts.find((c) => keyOf(c.name) === keyOf(partner))?.phone : null;
  if (listed && digits(listed) !== digits(phone!))
    out.push({ name: partner!, phone: formatPhone(listed) ?? listed, why: "Autre numéro, noté dans l'annuaire" });
  const last = visits[0];
  // Les locaux : le plombier passé hier ne répare pas l'éclairage, chaque métier est proposé.
  const premises = isPremises({ kind: issue.equipmentKind, name: issue.equipmentName });
  // Dépanneur noté sans numéro connu : la société venue la dernière fois, elle, se joint peut-être (C06-364).
  if (last?.name && !premises && (!partner || !out.some((x) => x.phone)))
    add(now(last.name), null, `Dernier passage le ${fr(last.on)}${was(last.name)}`);
  // Personne à joindre : les contacts de l'annuaire dont c'est le métier.
  if (premises || !out.some((x) => x.phone)) {
    const trades = premises ? PREMISES_TRADES : tradesForEquipment(issue.equipmentKind);
    for (const t of trades)
      for (const c of contacts
        .filter((x) => x.trade === t)
        .slice(0, premises ? 1 : 3 - out.filter((x) => x.phone).length))
        add(c.name, c.phone, `Annuaire, ${tradeOf(t).label.toLowerCase()}`);
  }
  return out;
}

/** Sociétés citées par les fiches d'équipement et le registre de sécurité, pour l'annuaire (C06-131). L'appelant a vérifié les droits. */
export async function citedProviders(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const E = schema.equipment,
    G = schema.registerEntries;
  const [equipment, register] = await Promise.all([
    dbx
      .selectDistinct({ name: E.servicePartner, phone: E.servicePhone, kind: E.kind })
      .from(E)
      .where(
        and(
          eq(E.organizationId, ctx.organizationId),
          eq(E.establishmentId, establishmentId),
          isNull(E.archivedAt),
          isNotNull(E.servicePartner),
        ),
      )
      .orderBy(asc(E.servicePartner), asc(E.servicePhone)),
    dbx
      .selectDistinct({ name: G.organism, topic: G.topic })
      .from(G)
      .where(
        and(
          eq(G.organizationId, ctx.organizationId),
          eq(G.establishmentId, establishmentId),
          eq(G.kind, "controle"),
          isNull(G.cancelledAt),
          isNotNull(G.organism),
        ),
      )
      .orderBy(asc(G.organism), asc(G.topic)),
  ]);
  return { equipment, register };
}
