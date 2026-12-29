/** Audit 360°, chantier 06, tour 7 : échéances annoncées à l'avance, équipement retiré, garantie. Données fictives. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { getIssue, listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { addQuote } from "@/lib/services/compliance/maintenance-devis";
import { pendingQuotes } from "@/lib/services/compliance/maintenance-repairs";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { maintenanceTodos, runMaintenanceReminders } from "@/lib/services/administratif/administratif-entretien";
import { addSafetyDevice } from "@/lib/services/administratif/administratif-registre-equipements";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { runSafetyReminders, safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { saveSheetAction } from "@/app/(app)/administratif/pannes/actions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: A.ctx }) }));

const now = new Date();
const T = todayParis(now);
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));
const at = (n: number) => new Date(now.getTime() + n * 86_400_000);
let est: { id: string; name: string }, hood: string;
const bell = (kind: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, A.ctx.userId), eq(schema.notifications.kind, kind)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prevoir");
  const co = await createCompany(A.ctx, { legalName: "Prévoir SAS" });
  est = {
    id: (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Prévoir" })).id,
    name: "Bistrot Prévoir",
  };
  hood = (
    await saveEquipment(A.ctx, null, { establishmentId: est.id, name: "Hotte", kind: "hotte", tempTracked: false })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("échéances annoncées à l'avance", () => {
  it("entretien : à l'accueil un mois avant, dans la cloche deux semaines avant", async () => {
    await recordIntervention(A.ctx, {
      equipmentId: hood,
      performedOn: day(-10),
      kind: "preventive",
      description: "Dégraissage",
      nextDueOn: day(25),
    });
    const todo = async (today: string) =>
      (await maintenanceTodos(A.ctx, est, { multi: false, today })).map((t) => [t.title, t.level, t.date]);
    expect(await todo(day(-6))).toEqual([]);
    expect(await todo(T)).toEqual([["Entretien à prévoir : Hotte", "semaine", day(25)]]);
    expect(await todo(day(26))).toEqual([["Entretien en retard : Hotte", "semaine", day(25)]]);
    expect(await runMaintenanceReminders(now, 11)).toBe(0);
    expect(await runMaintenanceReminders(at(12), 11)).toBe(1);
    expect((await bell("entretien_a_suivre"))[0]!.body).toContain("Entretien à prévoir : Hotte");
    expect((await bell("entretien_a_suivre"))[0]!.readAt).toBeNull();
    // C16-130 : entretien plus à prévoir (ici, vu à une date où il ne l'était pas encore), le rappel se règle seul.
    expect(await runMaintenanceReminders(now, 12)).toBe(0);
    expect((await bell("entretien_a_suivre"))[0]!.readAt).not.toBeNull();
  });

  it("restaurant tout neuf : le registre de sécurité se commence dans ALTAIR (C06-179)", async () => {
    expect((await adminBoard(A.ctx, est.id, { only: ["secu"] })).pieces[0]).toMatchObject({
      state: "manquant",
      source: "document",
      detail: "À commencer dans ALTAIR, ou ancien registre à déposer",
      href: `/administratif/securite?e=${est.id}#noter`,
    });
  });

  it("contrôle de sécurité : à prévoir, jamais urgent, et la pièce reste « Prête »", async () => {
    await addRegisterEntry(
      A.ctx,
      {
        establishmentId: est.id,
        kind: "controle",
        topic: "extincteurs",
        performedOn: day(-5),
        nextDueOn: day(20),
        result: "conforme",
      },
      T,
    );
    const todo = async (today: string) =>
      (await safetyTodos(A.ctx, est, { rh: false, multi: false, today })).map((t) => [t.title, t.level]);
    expect((await todo(T))[0]).toEqual([expect.stringMatching(/extincteurs : à prévoir$/i), "semaine"]);
    expect((await todo(day(21)))[0]).toEqual([expect.stringMatching(/extincteurs : à refaire$/i), "urgent"]);
    expect((await adminBoard(A.ctx, est.id, { only: ["secu"] })).pieces[0]!.state).toBe("pret");
    // C06-178 : le dossier dit que le contrôle est noté, seul le rapport manque ; l'électricité, jamais notée, ne change pas.
    const [elec, ext] = (await adminBoard(A.ctx, est.id, { only: ["elec", "ext"] })).pieces;
    expect(elec!.notedOn).toBeUndefined();
    expect(elec).toMatchObject({ code: "elec", state: "manquant", detail: "À déposer" });
    expect(ext).toMatchObject({
      code: "ext",
      state: "manquant",
      // Date proposée au dépôt du rapport (C06-180).
      notedOn: day(-5),
      detail: `Contrôle noté le ${day(-5).split("-").reverse().join("/")} au registre, rapport à déposer`,
    });
    expect(await runSafetyReminders(now, 11)).toBe(0);
    expect(await runSafetyReminders(at(8), 11)).toBe(1);
  });
});

describe("ce qui n'était jamais rappelé", () => {
  const place = async (name: string) => {
    const co = await createCompany(A.ctx, { legalName: `${name} SAS` });
    return { id: (await createEstablishment(A.ctx, { companyId: co.id, name })).id, name };
  };
  const todo = async (e: { id: string; name: string }, today = T) =>
    (await safetyTodos(A.ctx, e, { rh: true, multi: false, today })).map((t) => [t.title, t.detail, t.level]);

  it("C06-112 : action du document unique annoncée avant sa date, puis en retard", async () => {
    const e = await place("Bistrot Actions");
    const unit = await saveDuerpUnit(A.ctx, { establishmentId: e.id, name: "Cuisine" });
    await saveDuerpRisk(A.ctx, {
      unitId: unit.id,
      hazard: "chute",
      situation: "Sol mouillé",
      plannedAction: "Poser un tapis",
      actionDue: day(20),
    });
    const fr = day(20).split("-").reverse().join("/");
    expect(await todo(e, day(-11))).toEqual([]);
    expect(await todo(e)).toEqual([["Action de prévention à prévoir", `Poser un tapis, pour le ${fr}`, "semaine"]]);
    expect((await todo(e, day(21)))[0]).toEqual(["Action de prévention en retard", "Poser un tapis", "urgent"]);
  });

  it("C06-113 : extincteur installé depuis plus d'un an sans aucun contrôle noté", async () => {
    const e = await place("Bistrot Extincteurs");
    const add = (installedOn: string | null) =>
      addSafetyDevice(A.ctx, { establishmentId: e.id, kind: "extincteur", location: "Cuisine", installedOn });
    // Neuf, ou sans date : rien n'est supposé.
    await add(day(-30));
    await add(null);
    expect(await todo(e)).toEqual([]);
    await add(day(-400));
    const old = day(-400).split("-").reverse().join("/");
    expect(await todo(e)).toEqual([
      [
        expect.stringMatching(/extincteurs : jamais noté au registre$/),
        `extincteur, installation le ${old}`,
        "semaine",
      ],
    ]);
    // La cloche regarde aussi un restaurant qui n'a encore que des moyens de secours.
    await runSafetyReminders(now, 11);
    expect((await bell("securite_a_jour")).some((n) => n.title.startsWith(e.name))).toBe(true);
    // Semaine suivante, toujours pas lue : la nouvelle liste remplace l'ancienne (C16-141).
    const first = (await bell("securite_a_jour")).filter((n) => n.title.startsWith(e.name));
    await db
      .update(schema.notificationDeliveries)
      .set({ createdAt: at(-8) })
      .where(eq(schema.notificationDeliveries.title, first[0]!.title));
    await runSafetyReminders(now, 11);
    const both = (await bell("securite_a_jour")).filter((n) => n.title.startsWith(e.name));
    expect(both).toHaveLength(2 * first.length);
    expect(both.filter((n) => !n.readAt)).toHaveLength(first.length);
    await addRegisterEntry(
      A.ctx,
      { establishmentId: e.id, kind: "controle", topic: "extincteurs", performedOn: day(-5), result: "conforme" },
      T,
    );
    expect(await todo(e)).toEqual([]);
    const mine = async () => (await bell("securite_a_jour")).filter((n) => n.title.startsWith(e.name));
    expect((await mine()).some((n) => !n.readAt)).toBe(true);
    await runSafetyReminders(now, 12);
    expect((await mine()).every((n) => n.readAt)).toBe(true);
  });
});

describe("équipement", () => {
  it("retiré : sa panne et son devis ne sont plus à suivre, l'historique les garde ; remis, ils reviennent", async () => {
    const oven = (
      await saveEquipment(A.ctx, null, { establishmentId: est.id, name: "Four", kind: "four", tempTracked: false })
    ).id;
    const issue = (await reportIssue(A.ctx, { equipmentId: oven, title: "Porte cassée", severity: "genant" }, null)).id;
    await addQuote(A.ctx, { issueId: issue, repairer: "Chaud Fictif", amountHt: "90" }, null, now);
    const seen = async () => [
      (await listIssues(A.ctx, est.id, { openOnly: true })).length,
      (await pendingQuotes(A.ctx, [est.id])).length,
    ];
    expect(await seen()).toEqual([1, 1]);
    await setEquipmentArchived(A.ctx, oven, true);
    expect(await seen()).toEqual([0, 0]);
    expect((await listIssues(A.ctx, est.id)).find((i) => i.id === issue)).toMatchObject({ retired: true });
    await setEquipmentArchived(A.ctx, oven, false);
    expect(await seen()).toEqual([1, 1]);
  });

  it("garantie et dépanneur suivis jusqu'à la panne ; garantie avant la mise en service refusée", async () => {
    await expect(saveEquipmentDetails(A.ctx, hood, { installedOn: day(-10), warrantyUntil: day(-20) })).rejects.toThrow(
      /garantie ne peut pas finir/,
    );
    await saveEquipmentDetails(A.ctx, hood, {
      installedOn: day(-10),
      warrantyUntil: day(300),
      servicePartner: "Air Fictif",
      servicePhone: "01 99 00 45 10",
    });
    const id = (await reportIssue(A.ctx, { equipmentId: hood, title: "Moteur", severity: "bloquant" }, null)).id;
    expect(await getIssue(A.ctx, id)).toMatchObject({ warrantyUntil: day(300), servicePartner: "Air Fictif" });
  });

  it("deux personnes sur la même fiche : la seconde est prévenue", async () => {
    const marie = await createUser({
      email: "marie.fiche@test.local",
      displayName: "Marie Fictive",
      password: "MotDePasseTest-123",
    });
    await saveEquipmentDetails({ ...A.ctx, userId: marie }, hood, { brand: "Marque de Marie" });
    const f = new FormData();
    for (const [k, v] of Object.entries({ id: hood, brand: "Ma marque", ouvertDepuis: "60000" })) f.set(k, v);
    const r = await saveSheetAction({ status: "idle", message: null }, f);
    expect(r).toMatchObject({ status: "error", message: expect.stringMatching(/^Marie Fictive a modifié/) });
  });
});
