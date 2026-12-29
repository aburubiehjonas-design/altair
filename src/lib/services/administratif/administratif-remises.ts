/**
 * Administratif › Registre de sécurité (audit 360°, chantier 06) : équipements de protection remis aux salariés et attestations
 * de vigilance des prestataires. Ces deux registres existaient en base mais n'avaient plus de page depuis le retrait des modules
 * masqués (v0.747). Les noms des salariés et des prestataires sont réservés à la gestion de la conformité.
 */
import { packsOuverts } from "@/lib/services/account/module-packs";
import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { schema, db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { REGISTER_REMINDER_DAYS, proposedNextDue, topicKey } from "@/lib/admin/registers";
import { dueState } from "@/lib/business-docs/rules";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listRegister, vigilanceOverview } from "@/lib/services/compliance/registers-lecture";
import { addDays } from "@/lib/team/planning";
import { departedEmployees } from "./administratif-formations";
import { returnedGear } from "./administratif-rendus";
import { openPacks } from "./administratif-annuaire";

const R = schema.registerEntries,
  E = schema.employees,
  S = schema.suppliers;
const fr = (iso: string) => iso.split("-").reverse().join("/");
/** Au-delà, la date dépassée n'est plus rappelée : le prestataire n'intervient sans doute plus. */
const FORGET_AFTER_DAYS = 180;
/** Toutes les remises : à 1 000 lignes, les plus anciennes quittaient la page et la fiche à signer sans un mot (C06-435). */
const GEAR_ROWS = 20_000;
/** Un mois après un départ, l'équipement ne reviendra sans doute plus : la fiche et le registre le disent encore (C06-218). */
const RETURN_DAYS = 30;

/**
 * L'équipement suit la personne (C06-379). Après un changement de restaurant, l'ancien gardait le rappel de remplacement, même
 * une fois l'équipement remplacé dans le nouveau, qui lui ne voyait rien. La ligne reste au registre où elle a été notée.
 */
async function movedGear(organizationId: string, establishmentId: string, people: readonly string[], dbx: DB) {
  const F = schema.establishments;
  const [elsewhere, arrived] = await Promise.all([
    people.length
      ? dbx
          .select({ id: E.id, name: F.name })
          .from(E)
          .innerJoin(F, eq(F.id, E.establishmentId))
          .where(
            and(
              eq(E.organizationId, organizationId),
              inArray(E.id, [...new Set(people)]),
              ne(E.establishmentId, establishmentId),
            ),
          )
      : [],
    dbx
      .select({
        id: R.id,
        topic: R.topic,
        title: R.title,
        employeeId: R.employeeId,
        employeeName: sql<string | null>`${E.firstName} || ' ' || ${E.lastName}`,
        performedOn: R.performedOn,
        nextDueOn: R.nextDueOn,
        quantity: R.quantity,
        size: R.size,
        cancelledAt: R.cancelledAt,
        cancelReason: R.cancelReason,
        notedAt: F.name,
      })
      .from(R)
      .innerJoin(E, eq(E.id, R.employeeId))
      .innerJoin(F, eq(F.id, R.establishmentId))
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.kind, "epi"),
          eq(E.establishmentId, establishmentId),
          ne(R.establishmentId, establishmentId),
          isNull(R.cancelledAt),
        ),
      )
      .orderBy(desc(R.performedOn), desc(R.createdAt)),
  ]);
  return { elsewhere: new Map(elsewhere.map((x) => [x.id, x.name])), arrived };
}

/** Équipements remis, le plus récent d'abord ; les lignes annulées restent en fin de liste. */
export async function workGear(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const { entries: own } = await listRegister(ctx, establishmentId, "epi", today, dbx, GEAR_ROWS);
  const { elsewhere, arrived } = await movedGear(
    ctx.organizationId,
    establishmentId,
    own.flatMap((e) => (e.employeeId ? [e.employeeId] : [])),
    dbx,
  );
  const active = own.filter((e) => !e.cancelledAt);
  const entries = [
    ...[...active.map((e) => ({ ...e, notedAt: null })), ...arrived].sort((a, b) =>
      b.performedOn.localeCompare(a.performedOn),
    ),
    ...own.filter((e) => e.cancelledAt).map((e) => ({ ...e, notedAt: null })),
  ];
  const left = await departedEmployees(
    ctx.organizationId,
    entries.flatMap((e) => (e.employeeId ? [e.employeeId] : [])),
    today,
    dbx,
  );
  const back = await returnedGear(
    ctx.organizationId,
    entries.map((e) => e.id),
    dbx,
  );
  return entries.map((e) => ({
    id: e.id,
    topic: e.topic,
    title: e.title,
    employeeId: e.employeeId,
    employeeName: e.employeeName,
    /** Dernier jour du contrat d'un salarié parti : rien n'est plus à remplacer, l'équipement est à récupérer (C06-202). */
    leftOn: (e.employeeId && left.get(e.employeeId)) || null,
    /** Jour où le salarié l'a rendu (C06-213). */
    returnedOn: back.get(e.id) ?? null,
    /** Restaurant où travaille maintenant le salarié : c'est lui qui suit le remplacement et le retour (C06-379). */
    movedTo: (e.employeeId && elsewhere.get(e.employeeId)) || null,
    /** Restaurant qui a noté la remise, si ce n'est pas celui-ci : la ligne se corrige là-bas. */
    notedAt: e.notedAt,
    performedOn: e.performedOn,
    nextDueOn: e.nextDueOn,
    quantity: e.quantity,
    size: e.size,
    cancelledAt: e.cancelledAt,
    cancelReason: e.cancelReason,
  }));
}
export type WorkGear = Awaited<ReturnType<typeof workGear>>[number];

/** Attestations de vigilance : prestataires au-dessus du seuil ou déjà suivis. Null si le compte n'a pas les Achats. */
export async function supplierVigilance(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!(await openPacks(ctx, dbx)).includes("achats")) return null;
  const { rows } = await vigilanceOverview(ctx, establishmentId, today, dbx);
  const suppliers = await dbx
    .select({ id: S.id, name: S.name })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), isNull(S.archivedAt), isNull(S.deletedAt)))
    .orderBy(asc(S.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  if (!suppliers.length && !rows.length) return null;
  return {
    // Les montants d'achats restent dans les Achats : ici, seulement « au-dessus du seuil » ou non.
    rows: rows.map((r) => ({
      supplierId: r.supplierId,
      name: r.name,
      concerned: r.concerned,
      state: r.state,
      // L'attestation vaut pour toute l'organisation ; elle s'annule seulement là où elle a été notée (C06-147).
      entryId: r.attestation?.establishmentId === establishmentId ? r.attestation.id : null,
      elsewhere: !!r.attestation && r.attestation.establishmentId !== establishmentId,
      performedOn: r.attestation?.performedOn ?? null,
      dueOn: r.attestation
        ? (r.attestation.nextDueOn ?? proposedNextDue("vigilance", "urssaf", r.attestation.performedOn))
        : null,
    })),
    suppliers,
  };
}
export type SupplierVigilance = NonNullable<Awaited<ReturnType<typeof supplierVigilance>>>;

/**
 * Ce qui a été noté et arrive à échéance : équipements à remplacer et attestations à redemander. Seuls des nombres sortent
 * d'ici, aucun nom. Une attestation jamais demandée n'est pas rappelée : la page la montre. Comme sur la page, l'attestation la
 * plus récente compte même si elle a été notée dans un autre établissement, et rien n'est rappelé sans les Achats (C06-148).
 */
export async function handoversDue(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
  within: number = REGISTER_REMINDER_DAYS,
) {
  const purchases = (await packsOuverts(organizationId, dbx)).includes("achats");
  // L'équipement est suivi là où travaille le salarié, pas là où il l'a reçu (C06-379).
  const gearHere = and(
    eq(R.kind, "epi"),
    or(eq(E.establishmentId, establishmentId), and(isNull(E.id), eq(R.establishmentId, establishmentId))),
  );
  const rows = await dbx
    .select({
      id: R.id,
      establishmentId: R.establishmentId,
      kind: R.kind,
      topic: R.topic,
      title: R.title,
      employeeId: R.employeeId,
      supplierId: R.supplierId,
      performedOn: R.performedOn,
      nextDueOn: R.nextDueOn,
      gone: E.archivedAt,
      supplierArchived: S.archivedAt,
      supplierDeleted: S.deletedAt,
    })
    .from(R)
    .leftJoin(E, eq(E.id, R.employeeId))
    .leftJoin(S, eq(S.id, R.supplierId))
    .where(
      and(
        eq(R.organizationId, organizationId),
        purchases ? or(eq(R.kind, "vigilance"), gearHere) : gearHere,
        isNull(R.cancelledAt),
      ),
    )
    .orderBy(desc(R.performedOn), desc(R.createdAt));
  const followed = new Set(rows.filter((x) => x.establishmentId === establishmentId).map((x) => x.supplierId));
  const left = await departedEmployees(
    organizationId,
    rows.flatMap((x) => (x.kind === "epi" && x.employeeId ? [x.employeeId] : [])),
    today,
    dbx,
  );
  const back = await returnedGear(
    organizationId,
    rows.flatMap((x) => (x.kind === "epi" ? [x.id] : [])),
    dbx,
  );
  const seen = new Set<string>();
  const out = { gear: [] as string[], vigilance: [] as string[], toReturn: [] as string[] };
  // Une seule fois par salarié parti, avec son dernier jour.
  const oldest = addDays(today, -RETURN_DAYS);
  const leavers = new Set(
    rows.flatMap((x) => (x.kind === "epi" && x.employeeId && !back.has(x.id) ? [x.employeeId] : [])),
  );
  for (const id of leavers) {
    const on = left.get(id);
    if (on && on >= oldest) out.toReturn.push(on);
  }
  out.toReturn.sort();
  for (const x of rows) {
    const gear = x.kind === "epi";
    if (!gear && (x.topic !== "urssaf" || !followed.has(x.supplierId))) continue;
    // Seule la dernière remise, ou la dernière attestation, compte.
    const key = gear ? `${x.employeeId}|${topicKey(x)}` : `v|${x.supplierId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (gear ? x.gone || back.has(x.id) || left.has(x.employeeId ?? "") : x.supplierArchived || x.supplierDeleted)
      continue;
    const due = gear ? x.nextDueOn : (x.nextDueOn ?? proposedNextDue("vigilance", "urssaf", x.performedOn));
    if (!due) continue;
    const { days } = dueState(due, within, today);
    if (days === null || days > within || (!gear && days < -FORGET_AFTER_DAYS)) continue;
    out[gear ? "gear" : "vigilance"].push(due);
  }
  out.gear.sort();
  out.vigilance.sort();
  return out;
}

/** Fiche de remise à faire signer : une partie par salarié, avec tout ce qui lui a été remis. */
export async function workGearPdf(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<Uint8Array> {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = (await workGear(ctx, establishmentId, today, dbx)).filter((r) => !r.cancelledAt).reverse();
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "register.export",
    entityType: "establishment",
    entityId: est.id,
    after: { kind: "epi", rows: rows.length },
  });
  const people = new Map<string, WorkGear[]>();
  for (const r of rows) {
    const key = r.employeeId ?? "";
    people.set(key, [...(people.get(key) ?? []), r]);
  }
  const blocks: Block[] = [
    { kind: "title", text: "Équipements de protection remis aux salariés" },
    { kind: "subtitle", text: `${est.name} · édité le ${fr(today)}` },
  ];
  if (!rows.length) blocks.push({ kind: "para", text: "Aucun équipement noté." });
  const name = (g: WorkGear[]) => g[0]!.employeeName ?? "Donnée manquante";
  for (const gear of [...people.values()].sort((a, b) => name(a).localeCompare(name(b), "fr")))
    blocks.push(
      { kind: "heading", text: name(gear), keep: 60 + Math.min(gear.length, 15) * 18 + 90 },
      {
        kind: "table",
        columns: [
          { label: "Remis le", width: 2 },
          { label: "Équipement", width: 5 },
          { label: "Taille", width: 1.5 },
          { label: "Quantité", width: 1.5, align: "right" },
          { label: "À remplacer le", width: 2 },
          { label: "Rendu le", width: 2 },
        ],
        rows: gear.map((g) => [
          fr(g.performedOn),
          g.title,
          g.size ?? "",
          // Laissée vide, la quantité n'est pas « 1 » : le salarié signe cette feuille (C06-299).
          g.quantity === null ? "Donnée manquante" : String(g.quantity),
          g.nextDueOn && !g.returnedOn ? fr(g.nextDueOn) : "",
          g.returnedOn ? fr(g.returnedOn) : "",
        ]),
      },
      { kind: "signatures", left: ["Signature du responsable"], right: ["Signature du salarié"] },
    );
  return renderPdf(blocks, {
    title: "Équipements de protection remis aux salariés",
    author: "ALTAIR",
    subject: est.name,
    footer: `${est.name} · Confidentiel`,
  });
}
