/**
 * Lot 1 de l'audit HACCP v0.610 : écarts maîtrisés (HX-01, HX-03, HX-04, HX-11).
 * Un salarié propose, un responsable clôt ; « vu. » refusé ; hors plage clos seulement après retour en plage ;
 * livraison et analyse non conformes ouvrent un écart ; résultat de laboratoire figé sans motif ; relances 2 h / 24 h.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser } from "@/lib/services/core/auth";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import {
  closeForCancelledSourceTx,
  closeCorrectiveAction,
  decideCorrectiveAction,
  reportCorrectiveAction,
} from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective-rappels";
import { recordLabVisit, setLabResult } from "@/lib/services/haccp/lab-sampling";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, staff: AccessContext, chef: AccessContext, director: AccessContext;
const CA = schema.haccpCorrectiveActions;

async function member(name: string, role: AccessContext["role"]): Promise<AccessContext> {
  const userId = await createUser({ email: `${name}@lot1.test`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.ctx.organizationId, role });
  return { userId, organizationId: A.ctx.organizationId, role, establishmentIds: null };
}
const notes = async (userId: string, kind: string) =>
  (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, kind)))
  )[0]!.n;
/** Message PostgreSQL d'une requête refusée par une garde (Drizzle l'enveloppe dans « Failed query »). */
const dbRefusal = async (q: PromiseLike<unknown>) => {
  try {
    await q;
  } catch (e) {
    return String((e as { cause?: { message?: string } }).cause?.message ?? e);
  }
  return "accepté";
};
const action = async (id: string) => (await db.select().from(CA).where(eq(CA.id, id)))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot1");
  const co = await createCompany(A.ctx, { legalName: "Lot1 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Lot1" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo 1",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "3",
    })
  ).id;
  staff = await member("salarie", "staff");
  chef = await member("chef", "chef");
  director = await member("directeur", "director");
});
afterAll(async () => {
  await pool.end();
});

describe("HX-01 : un salarié propose, un responsable clôt", () => {
  it("« vu. » refusé, proposition à valider + notification, validation, refus", async () => {
    const id = await reportCorrectiveAction(staff, { establishmentId: est, title: "Colis de viande ouvert" });
    await expect(closeCorrectiveAction(staff, id, "vu.")).rejects.toThrow(/quelques mots/);
    await expect(
      closeCorrectiveAction(staff, id, { immediateAction: "inconnue", actionTaken: "Produits jetés ce matin" }),
    ).rejects.toThrow(/inconnue/);
    expect(
      await closeCorrectiveAction(staff, id, {
        immediateAction: "isoles",
        actionTaken: "Colis mis de côté, fournisseur appelé",
      }),
    ).toEqual({ closed: false });
    let row = await action(id);
    expect(row.closedAt).toBeNull();
    expect(row.proposedBy).toBe(staff.userId);
    expect(await notes(chef.userId, "ecart_a_valider")).toBe(1);
    // Un salarié ne valide pas.
    await expect(decideCorrectiveAction(staff, id, "valider")).rejects.toThrow();
    // Refus : la proposition est effacée, le motif gardé, l'auteur prévenu.
    await expect(decideCorrectiveAction(chef, id, "refuser", "")).rejects.toThrow(/pourquoi/i);
    const unread = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.userId, director.userId), sql`${schema.notifications.readAt} is null`))
      ).filter((n) => n.title === "Écart à valider : Colis de viande ouvert").length;
    expect(await unread()).toBe(1);
    await decideCorrectiveAction(chef, id, "refuser", "Il faut jeter le colis");
    // Réglé par le chef : plus « non lu » chez le directeur.
    expect(await unread()).toBe(0);
    row = await action(id);
    expect(row).toMatchObject({
      proposedAt: null,
      proposedAction: null,
      refusalNote: "Il faut jeter le colis",
      closedAt: null,
    });
    expect(await notes(staff.userId, "ecart_a_valider")).toBe(1);
    await closeCorrectiveAction(staff, id, { immediateAction: "jetes", actionTaken: "Colis jeté, perte déclarée" });
    expect(await unread()).toBe(1);
    await decideCorrectiveAction(chef, id, "valider");
    row = await action(id);
    expect(row.closedBy).toBe(chef.userId);
    expect(row.actionTaken).toBe("Produits jetés : Colis jeté, perte déclarée");
    expect(row.refusalNote).toBeNull();
    // Garde base : une action close ne change plus.
    expect(await dbRefusal(db.update(CA).set({ title: "autre" }).where(eq(CA.id, id)))).toMatch(/close/);
  });

  it("C01-291 : une proposition réécrite pendant sa lecture n'est ni validée ni refusée", async () => {
    const id = await reportCorrectiveAction(staff, { establishmentId: est, title: "Sac de farine percé" });
    await closeCorrectiveAction(staff, id, { actionTaken: "Sac mis de côté dans la réserve" });
    const lue = (await action(id)).proposedAt!.toISOString();
    await new Promise((r) => setTimeout(r, 5));
    await closeCorrectiveAction(staff, id, { actionTaken: "Sac remis en rayon après tri" });
    for (const d of ["valider", "refuser"] as const)
      await expect(decideCorrectiveAction(chef, id, d, "Il faut jeter le sac", undefined, lue)).rejects.toThrow(
        /vient d'être modifiée/,
      );
    const row = await action(id);
    expect([row.closedAt, row.proposedAction]).toEqual([null, "Sac remis en rayon après tri"]);
    await decideCorrectiveAction(chef, id, "valider", null, undefined, row.proposedAt!.toISOString());
    expect((await action(id)).actionTaken).toBe("Sac remis en rayon après tri");
  });

  it("hors plage : clôture refusée sans relevé revenu dans la plage, sauf produits jetés", async () => {
    await recordTemperatures(staff, {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "9", correctiveAction: "Porte refermée, contrôle refait après" }],
    });
    await expect(
      recordTemperatures(staff, {
        establishmentId: est,
        entries: [{ equipmentId: frigo, temperature: "9", correctiveAction: "ok" }],
      }),
    ).rejects.toThrow(/quelques mots/);
    const [ca] = await db
      .select()
      .from(CA)
      .where(and(eq(CA.source, "releve_hors_plage"), sql`${CA.closedAt} is null`));
    await expect(
      closeCorrectiveAction(chef, ca!.id, { immediateAction: "regle", actionTaken: "Thermostat réglé à 2 °C" }),
    ).rejects.toThrow(/revenu dans la plage/);
    // Salarié : la proposition passe, la validation attend le retour en plage.
    await closeCorrectiveAction(staff, ca!.id, { immediateAction: "regle", actionTaken: "Thermostat réglé à 2 °C" });
    await expect(decideCorrectiveAction(chef, ca!.id, "valider")).rejects.toThrow(/revenu dans la plage/);
    await recordTemperatures(staff, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "2" }] });
    await decideCorrectiveAction(chef, ca!.id, "valider");
    expect((await action(ca!.id)).closedAt).not.toBeNull();
    // Nouvel écart : « produits jetés » permet de clore sans attendre.
    await recordTemperatures(staff, {
      establishmentId: est,
      entries: [
        {
          equipmentId: frigo,
          temperature: "12",
          correctiveAction: "Produits jetés (température trop élevée trop longtemps)",
        },
      ],
    });
    const [ca2] = await db
      .select()
      .from(CA)
      .where(and(eq(CA.source, "releve_hors_plage"), sql`${CA.closedAt} is null`));
    expect(
      await closeCorrectiveAction(chef, ca2!.id, {
        immediateAction: "jetes",
        actionTaken: "Tout le contenu du frigo jeté",
      }),
    ).toEqual({ closed: true });
  });
});

describe("HX-03 : livraison non conforme", () => {
  it("acceptée avec réserves : un écart « reception » + notification", async () => {
    const before = await notes(chef.userId, "ecart_ouvert");
    await expect(
      createReceptionControl(staff, {
        establishmentId: est,
        supplierName: "Marée",
        decision: "accepte_reserve",
        correctiveAction: "ok",
        lines: [{ label: "Saumon frais", category: "frais", temperature: "9" }],
      }),
    ).rejects.toThrow(/quelques mots/);
    const c = await createReceptionControl(staff, {
      establishmentId: est,
      supplierName: "Marée",
      decision: "accepte_reserve",
      correctiveAction: "Saumon isolé, avoir demandé au livreur",
      lines: [{ label: "Saumon frais", category: "frais", temperature: "9" }],
    });
    const rows = await db
      .select()
      .from(CA)
      .where(and(eq(CA.source, "reception"), eq(CA.sourceId, c.id)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toContain("Marée");
    expect(await notes(chef.userId, "ecart_ouvert")).toBe(before + 1);
  });
});

describe("écart signalé par l'équipe et proposition devenue sans objet", () => {
  const title = "Bac de crème laissé hors du froid";
  const unread = async (userId: string, t: string) =>
    (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId))).filter(
      (n) => n.title === t && !n.readAt,
    ).length;

  it("les responsables sont prévenus tout de suite, pas l'auteur (C01-323)", async () => {
    await reportCorrectiveAction(staff, { establishmentId: est, title, detail: "Deux heures sur le plan de travail" });
    expect(await unread(chef.userId, `Écart signalé : ${title}`)).toBe(1);
    expect(await unread(staff.userId, `Écart signalé : ${title}`)).toBe(0);
    await reportCorrectiveAction(chef, { establishmentId: est, title: "Joint fendu" });
    expect(await unread(chef.userId, "Écart signalé : Joint fendu")).toBe(0);
  });

  it("relevé annulé : « à valider » et « refusée » ne restent pas non lues (C01-325)", async () => {
    const sourceId = crypto.randomUUID();
    const id = await db.transaction((tx) =>
      openCorrectiveActionTx(tx, {
        organizationId: A.org.id,
        establishmentId: est,
        source: "huile",
        sourceId,
        dedupKey: `huile:${sourceId}`,
        title: "Friteuse d'essai trop chaude",
      }),
    );
    const waiting = "Écart à valider : Friteuse d'essai trop chaude",
      refused = "Action refusée : Friteuse d'essai trop chaude";
    await closeCorrectiveAction(staff, id, "Thermostat baissé à 170");
    await decideCorrectiveAction(chef, id, "refuser", "Changez l'huile");
    await settleSolvedAlerts();
    expect(await unread(staff.userId, refused)).toBe(1);
    await closeCorrectiveAction(staff, id, "Huile changée puis contrôlée");
    await settleSolvedAlerts();
    expect(await unread(staff.userId, refused)).toBe(0);
    expect(await unread(chef.userId, waiting)).toBe(1);
    await closeForCancelledSourceTx(db, chef, { source: "huile", sourceIds: [sourceId], why: "mauvaise friteuse" });
    await settleSolvedAlerts();
    expect(await unread(chef.userId, waiting)).toBe(0);
  });
});

describe("HX-04 : laboratoire", () => {
  it("C01-075 et C01-076 : non conforme dès la saisie ouvre un écart ; un écart clos ne cache pas un nouveau non conforme", async () => {
    const before = await notes(director.userId, "ecart_ouvert");
    const v = await recordLabVisit(
      staff,
      { establishmentId: est, visitOn: "2026-12-02", samples: "Mousse au chocolat", result: "non_conforme" },
      new Date("2026-12-07T10:00:00Z"),
    );
    const gaps = () =>
      db
        .select()
        .from(CA)
        .where(and(eq(CA.source, "laboratoire"), eq(CA.sourceId, v.id)));
    expect(await gaps()).toHaveLength(1);
    expect((await gaps())[0]!.detail).toContain("Mousse au chocolat");
    expect(await notes(director.userId, "ecart_ouvert")).toBe(before + 1);

    // Encore ouvert : le même écart suffit.
    await setLabResult(chef, v.id, { result: "conforme", correctionReason: "Rapport rectifié par le laboratoire" });
    await setLabResult(chef, v.id, { result: "non_conforme", correctionReason: "Erreur, le rapport reste mauvais" });
    expect(await gaps()).toHaveLength(1);

    // Clos entre-temps : un nouveau s'ouvre, l'ancien n'est pas retouché.
    await closeForCancelledSourceTx(db, chef, { source: "laboratoire", sourceIds: [v.id], why: "essai" });
    await setLabResult(chef, v.id, { result: "conforme", correctionReason: "Rapport rectifié par le laboratoire" });
    await setLabResult(chef, v.id, { result: "non_conforme", correctionReason: "Contre-analyse encore mauvaise" });
    expect((await gaps()).map((g) => !g.closedAt).sort()).toEqual([false, true]);
  });

  it("non conforme ouvre un écart ; résultat rendu figé sans motif et sans responsable", async () => {
    const v = await recordLabVisit(
      staff,
      { establishmentId: est, visitOn: "2026-12-01", samples: "Blanquette" },
      new Date("2026-12-07T10:00:00Z"),
    );
    await setLabResult(staff, v.id, { result: "non_conforme", resultNote: "Listeria détectée" });
    expect(
      await db
        .select()
        .from(CA)
        .where(and(eq(CA.source, "laboratoire"), eq(CA.sourceId, v.id))),
    ).toHaveLength(1);
    expect(await notes(director.userId, "ecart_ouvert")).toBeGreaterThanOrEqual(1);
    await expect(setLabResult(staff, v.id, { result: "conforme" })).rejects.toThrow(/responsable/);
    await expect(setLabResult(chef, v.id, { result: "conforme", correctionReason: "erreur" })).rejects.toThrow(/motif/);
    // Garde base : changer un résultat rendu sans motif est refusé même en SQL direct.
    expect(
      await dbRefusal(db.update(schema.labVisits).set({ result: "conforme" }).where(eq(schema.labVisits.id, v.id))),
    ).toMatch(/motif/);
    await setLabResult(chef, v.id, { result: "conforme", correctionReason: "Erreur de saisie, rapport rectifié reçu" });
    const [after] = await db.select().from(schema.labVisits).where(eq(schema.labVisits.id, v.id));
    expect(after!.result).toBe("conforme");
    // Le retour à « conforme » ne ferme pas l'écart ouvert : un responsable le clôt.
    const [ca] = await db
      .select()
      .from(CA)
      .where(and(eq(CA.source, "laboratoire"), eq(CA.sourceId, v.id)));
    expect(ca!.closedAt).toBeNull();
  });
});

describe("HX-11 : relances des écarts ouverts", () => {
  it("2 h : responsables ; même passe relancée : rien ; 25 h : direction aussi", async () => {
    // Un seul écart ouvert dans la fenêtre : on vieillit uniquement celui-ci.
    const id = await reportCorrectiveAction(staff, { establishmentId: est, title: "Joint de chambre froide abîmé" });
    const t0 = new Date("2026-12-18T08:00:00Z");
    await db.execute(sql`alter table haccp_corrective_actions disable trigger haccp_corrective_actions_guard`);
    await db.execute(
      sql`update haccp_corrective_actions set detected_at = now() - interval '100 days' where id <> ${id} and closed_at is null`,
    );
    await db.execute(sql`update haccp_corrective_actions set detected_at = ${t0} where id = ${id}`);
    await db.execute(sql`alter table haccp_corrective_actions enable trigger haccp_corrective_actions_guard`);
    const at = (h: number) => new Date(t0.getTime() + h * 3_600_000);
    const dirBefore = await notes(director.userId, "ecart_en_retard");
    expect(await runCorrectiveReminders(at(1))).toEqual({ sent: 0, establishments: 0 });
    // C16-126 : rien n'est noté pendant une suspension, la relance part à la réouverture.
    const pause = (suspendedAt: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt }).where(eq(schema.organizations.id, A.org.id));
    await pause(new Date());
    expect(await runCorrectiveReminders(at(2.5))).toEqual({ sent: 0, establishments: 0 });
    await pause(null);
    // C16-207 : ni quand personne ne peut la recevoir.
    await db.update(schema.users).set({ disabledAt: new Date() });
    expect(await runCorrectiveReminders(at(2.5))).toEqual({ sent: 0, establishments: 0 });
    await db.update(schema.users).set({ disabledAt: null });
    expect(await runCorrectiveReminders(at(2.5))).toEqual({ sent: 1, establishments: 1 });
    expect(await notes(chef.userId, "ecart_en_retard")).toBe(1);
    expect(await notes(director.userId, "ecart_en_retard")).toBe(dirBefore + 1); // le directeur a aussi haccp.manage
    expect(await runCorrectiveReminders(at(3))).toEqual({ sent: 0, establishments: 0 });
    expect(await runCorrectiveReminders(at(25))).toEqual({ sent: 1, establishments: 1 });
    expect(await notes(chef.userId, "ecart_en_retard")).toBe(2);
    expect(await notes(A.userId, "ecart_en_retard")).toBe(2); // propriétaire (members.manage)
    expect(await runCorrectiveReminders(at(26))).toEqual({ sent: 0, establishments: 0 });
    // Un deuxième écart : le nouveau rappel donne les deux et remplace le précédent, qui n'est plus « non lu ».
    const id2 = await reportCorrectiveAction(staff, { establishmentId: est, title: "Porte du congélateur" });
    await db.execute(sql`alter table haccp_corrective_actions disable trigger haccp_corrective_actions_guard`);
    await db.execute(sql`update haccp_corrective_actions set detected_at = ${at(24)} where id = ${id2}`);
    await db.execute(sql`alter table haccp_corrective_actions enable trigger haccp_corrective_actions_guard`);
    expect(await runCorrectiveReminders(at(27))).toEqual({ sent: 1, establishments: 1 });
    const F = schema.notifications;
    const left = await db
      .select({ title: F.title, body: F.body })
      .from(F)
      .where(and(eq(F.userId, chef.userId), eq(F.kind, "ecart_en_retard"), isNull(F.readAt)));
    expect(left).toHaveLength(1);
    expect(left[0]!.title).toMatch(/^2 écarts HACCP ouverts à .+, le plus ancien depuis plus de 24 h$/);
    expect(left[0]!.body).toBe("Porte du congélateur · Joint de chambre froide abîmé");
  });
});
