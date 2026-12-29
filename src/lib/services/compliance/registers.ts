/**
 * Registres de conformité sans papier (v0.162) : EPI remis, exercices incendie, contrôles réglementaires réels,
 * attestations de vigilance des fournisseurs.
 *
 * Automatique d'abord (CLAUDE.md, ADR-173) :
 * - Contrôles : chaque rapport rangé dans Documents (lignes « Sécurité et contrôles » et catégorie « Contrôles
 *   réglementaires ») devient une ligne du registre, avec sa date, son organisme et son échéance, sans ressaisie.
 * - Vigilance : les fournisseurs concernés sont trouvés dans les achats des 12 derniers mois (seuil de 5 000 € HT) ;
 *   il ne reste qu'à ranger l'attestation reçue.
 * - Prochaine échéance proposée selon une périodicité sourcée, à valider par un professionnel.
 * Jamais supprimé : une ligne erronée est annulée avec un motif (audit conservé).
 */
import { and, eq, isNull, notInArray, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { topicOf, WORKS_TOPIC, isNamedTopic, proposedNextDue, topicKey } from "@/lib/admin/registers";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { yearTooFar } from "@/lib/format/echeance-loin";
import {
  type RegisterEntryInput,
  registerEntrySchema,
  RegisterError,
  ownDocument,
  type Tx,
} from "@/lib/services/compliance/registers-commun";

/** Ajoute une ligne à un registre. Droits : conformité (gestion). */
export async function addRegisterEntry(
  ctx: AccessContext,
  input: RegisterEntryInput,
  today: string,
  dbx: DB = defaultDb,
  /** Ligne écrite avec une intervention d'entretien : annulée avec elle, sauf si un rapport l'a rejointe. */
  sourceRef: string | null = null,
  /** Salarié déjà sur la ligne corrigée : il a pu changer d'établissement depuis. */
  known: string | null = null,
) {
  assertPermission(ctx, "compliance.manage");
  const d = registerEntrySchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const topic = topicOf(d.kind, d.topic);
  if (!topic) throw new RegisterError("Type inconnu pour ce registre.");
  if (d.performedOn > today)
    throw new RegisterError("La date ne peut pas être dans le futur : le registre consigne ce qui a été fait.");
  if (d.kind === "epi" && !d.employeeId) throw new RegisterError("Indiquez le salarié à qui l'équipement a été remis.");
  if (d.kind === "epi" && d.topic === "autre" && !d.title) throw new RegisterError("Écrivez le nom de cet équipement.");
  if (d.kind === "vigilance" && !d.supplierId) throw new RegisterError("Indiquez le fournisseur de l'attestation.");
  // Un exercice sans personne comptait comme fait et éteignait le rappel pour six mois (C06-204).
  if (d.kind === "exercice_incendie" && !d.participants)
    throw new RegisterError("Indiquez le nombre de participants à l'exercice : au moins une personne.");
  // Un nom écrit sous un autre type était perdu : le monte-charge devenait un contrôle des extincteurs (C06-074).
  if (d.kind === "controle" && d.topic === "autre" && !d.title)
    throw new RegisterError("Écrivez le nom de ce contrôle : ascenseur, monte-charge…");
  if (d.kind === "controle" && d.topic === WORKS_TOPIC && !d.title)
    throw new RegisterError("Écrivez la nature des travaux : cloison déplacée, cuisine refaite…");
  if (d.kind === "controle" && !isNamedTopic(d.topic) && d.title && d.title !== topic.label)
    throw new RegisterError(
      `Vous avez écrit « ${d.title} » mais choisi « ${topic.label} ». Choisissez « Autre contrôle », ou videz le nom.`,
    );
  if (d.employeeId) {
    const [e] = await dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.id, d.employeeId),
          eq(schema.employees.organizationId, ctx.organizationId),
          d.employeeId === known ? undefined : eq(schema.employees.establishmentId, d.establishmentId),
        ),
      );
    if (!e) throw new RegisterError("Salarié introuvable dans cet établissement.", { code: "introuvable" });
  }
  if (d.supplierId) {
    const [s] = await dbx
      .select({ id: schema.suppliers.id })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.id, d.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
    if (!s) throw new RegisterError("Fournisseur introuvable.", { code: "introuvable" });
  }
  if (d.documentId) await ownDocument(ctx, d.documentId, d.establishmentId, dbx);
  const nextDueOn = d.nextDueOn ?? proposedNextDue(d.kind, d.topic, d.performedOn);
  if (nextDueOn && nextDueOn < d.performedOn)
    throw new RegisterError("L'échéance ne peut pas précéder la date de réalisation.");
  const far = yearTooFar(d.performedOn, d.nextDueOn);
  if (far) throw new RegisterError(far);
  return dbx.transaction(async (tx) => {
    // Tenu et relu (C12-374) : supprimé à l'instant, il donnait « Erreur technique ».
    if (d.supplierId && !(await tenirFournisseurUnchecked(tx, ctx.organizationId, d.supplierId, true)))
      throw new RegisterError("Fournisseur introuvable.", { code: "introuvable" });
    if (d.kind === "controle") {
      const done = await completeReport(ctx, d, topic.label, tx, sourceRef);
      if (done) return done;
    }
    const [row] = await tx
      .insert(schema.registerEntries)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        kind: d.kind,
        topic: d.topic,
        title: d.title ?? topic.label,
        employeeId: d.employeeId,
        supplierId: d.supplierId,
        organism: d.organism,
        performedOn: d.performedOn,
        nextDueOn,
        quantity: d.quantity,
        size: d.size,
        result: d.result,
        participants: d.participants,
        durationMinutes: d.durationMinutes,
        observations: d.observations,
        documentId: d.documentId,
        source: "saisie",
        sourceRef,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.add",
      entityType: "register_entry",
      entityId: row!.id,
      after: { ...d, nextDueOn },
    });
    return row!;
  });
}

/**
 * Plusieurs équipements remis le même jour à un salarié, comme à son arrivée : une ligne chacun, toutes ou aucune (C06-189).
 * La taille, la quantité et la date de remplacement ne valent que pour le premier.
 */
export async function addHandover(
  ctx: AccessContext,
  input: Omit<RegisterEntryInput, "kind">,
  also: readonly string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const others = [...new Set(also)].filter((t) => t && t !== input.topic);
  if (others.includes("autre")) throw new RegisterError("Un autre équipement se note à part, avec son nom.");
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const rows = [await addRegisterEntry(ctx, { ...input, kind: "epi" }, today, t)];
    const { establishmentId, employeeId, performedOn } = input;
    for (const topic of others)
      rows.push(
        await addRegisterEntry(
          ctx,
          { establishmentId, employeeId, performedOn, kind: "epi", topic, quantity: 1 },
          today,
          t,
        ),
      );
    return rows;
  });
}

/**
 * Une visite qui couvre plusieurs contrôles : une ligne chacun, toutes ou aucune, au lieu de ressaisir la même date et le même
 * organisme (C06-185). Chaque ligne a sa propre échéance. Des réserves, une prochaine date ou une observation écrites dans le
 * formulaire ne concernent que le premier contrôle : elles ne sont jamais recopiées sur les autres.
 */
export async function addControlVisit(
  ctx: AccessContext,
  input: Omit<RegisterEntryInput, "kind">,
  also: readonly string[],
  today: string,
  dbx: DB = defaultDb,
  /** Exercice : l'évacuation, le rappel des consignes et les extincteurs se font souvent le même jour (C06-203). */
  kind: "controle" | "exercice_incendie" = "controle",
) {
  assertPermission(ctx, "compliance.manage");
  const others = [...new Set(also)].filter((t) => t && t !== input.topic);
  if (others.some(isNamedTopic)) throw new RegisterError("Un autre contrôle se note à part, avec son nom.");
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const rows = [await addRegisterEntry(ctx, { ...input, kind }, today, t)];
    for (const topic of others)
      rows.push(
        await addRegisterEntry(
          ctx,
          {
            establishmentId: input.establishmentId,
            kind,
            topic,
            performedOn: input.performedOn,
            organism: input.organism,
            participants: input.participants,
            result: input.result === "conforme" ? "conforme" : null,
          },
          today,
          t,
        ),
      );
    return rows;
  });
}

/**
 * Contrôles ou exercices qui viennent d'être notés et qui étaient déjà au registre le même jour, souvent écrits par un collègue
 * (C05-126). Deux passages le même jour restent possibles : rien n'est refusé, la personne est seulement prévenue.
 */
export async function alreadyThatDay(
  ctx: AccessContext,
  written: readonly {
    id: string;
    establishmentId: string;
    kind: string;
    topic: string;
    title: string;
    performedOn: string;
  }[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "compliance.view");
  const [first] = written;
  if (!first) return [];
  await requireEstablishment(ctx, first.establishmentId, dbx);
  const r = schema.registerEntries;
  const there = await dbx
    .select({ topic: r.topic, title: r.title })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, first.establishmentId),
        eq(r.kind, first.kind),
        eq(r.performedOn, first.performedOn),
        isNull(r.cancelledAt),
        notInArray(
          r.id,
          written.map((x) => x.id),
        ),
      ),
    );
  const known = new Set(there.map(topicKey));
  return written.filter((x) => known.has(topicKey(x))).map((x) => x.title);
}

/**
 * Le rapport de ce contrôle, à la même date, est déjà au registre sans résultat : ce qui est noté complète sa ligne au lieu
 * d'en ajouter une seconde pour le même passage (C06-054). Rend null s'il n'y a rien à compléter.
 */
async function completeReport(
  ctx: AccessContext,
  d: z.output<typeof registerEntrySchema>,
  label: string,
  tx: Tx,
  sourceRef: string | null,
) {
  // Une ligne liée à un autre document choisi garde son propre lien.
  if (d.documentId) return null;
  await unSeulGeste(tx, `registre-documents:${d.establishmentId}`);
  const r = schema.registerEntries;
  const same = await tx
    .select()
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, d.establishmentId),
        eq(r.kind, "controle"),
        eq(r.topic, d.topic),
        eq(r.performedOn, d.performedOn),
        eq(r.source, "document"),
        isNull(r.result),
        isNull(r.cancelledAt),
      ),
    )
    .orderBy(desc(r.createdAt));
  const key = topicKey({ topic: d.topic, title: d.title ?? label });
  const before = same.find((x) => topicKey(x) === key);
  if (!before) return null;
  const after = {
    result: d.result,
    organism: before.organism ?? d.organism,
    nextDueOn: d.nextDueOn ?? before.nextDueOn,
    observations: [before.observations, d.observations].filter(Boolean).join("\n") || null,
  };
  const [row] = await tx.update(r).set(after).where(eq(r.id, before.id)).returning();
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "register.complete",
    entityType: "register_entry",
    entityId: before.id,
    before: {
      result: before.result,
      organism: before.organism,
      nextDueOn: before.nextDueOn,
      observations: before.observations,
    },
    // De quoi retirer cet ajout si l'intervention qui l'a écrit est annulée.
    after: { ...after, ...(sourceRef ? { ref: sourceRef, added: d.observations } : {}) },
  });
  return row!;
}
