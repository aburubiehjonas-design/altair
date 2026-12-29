import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, isNull } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { noticeIbanChange } from "@/lib/services/account/security-alerts";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { finishCooling, startCooling } from "@/lib/services/haccp/haccp-cooling";
import { recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import {
  listChecklistTemplates,
  saveChecklistTemplate,
  submitChecklist,
} from "@/lib/services/haccp/haccp-listes-controle";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { startProductTemperature } from "@/lib/services/haccp/haccp-trace-temperatures";
import { revokeEmployeeAccess } from "@/lib/services/team/employee-acces";
import { deleteEmployeeFile, uploadEmployeeFileDetailed } from "@/lib/services/team/employee-fichiers";
import {
  createPayslipBatch,
  distributePayslipBatch,
  getPayslipBatch,
  payslipMonthStatus,
} from "@/lib/services/team/payslip-batches";
import { sendWeekNotice } from "@/lib/services/team/planning-notices";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// C16-247 à C16-249 : alertes utilisées par le logiciel qu'aucun essai ne déclenchait. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, chefId: string, cook: AccessContext, lina: { id: string; userId: string }, tom: string;
const N = schema.notifications;

async function member(name: string, role: "manager" | "staff") {
  const userId = await createUser({
    email: `${name.toLowerCase()}@exemple.test`,
    displayName: name,
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role });
  return userId;
}
const bells = (kind: string, userId?: string) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.organizationId, A.org.id), eq(N.kind, kind), ...(userId ? [eq(N.userId, userId)] : [])))
    .orderBy(desc(N.createdAt));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alertes");
  const co = await createCompany(A.ctx, { legalName: "Alertes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  chefId = await member("Chef", "manager");
  cook = { ...A.ctx, userId: await member("Cuisinier", "staff"), role: "staff" };
  const mk = async (firstName: string, lastName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: lastName,
        lastName,
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "12,5",
        },
      })
    ).id;
  lina = { id: await mk("Lina", "Exemple"), userId: await member("Lina", "staff") };
  await db.update(schema.employees).set({ userId: lina.userId }).where(eq(schema.employees.id, lina.id));
  tom = await mk("Tom", "Fictif");
});
afterAll(async () => {
  await pool.end();
});

describe("contrôle non conforme saisi par un cuisinier : les responsables HACCP sont prévenus", () => {
  const cases: [string, string, () => Promise<{ id: string }>][] = [
    [
      "huile_non_conforme",
      "/haccp/huile",
      async () => {
        const fryer = (
          await saveEquipment(A.ctx, null, {
            establishmentId: est,
            name: "Friteuse 1",
            kind: "friteuse",
            tempMax: "175",
          })
        ).id;
        return recordOilCheck(cook, {
          establishmentId: est,
          equipmentId: fryer,
          kind: "controle",
          polarPct: "27,5",
          correctiveAction: "Huile changée",
        });
      },
    ],
    [
      "temperature_produit_non_conforme",
      "/haccp/temperatures-produit",
      () =>
        startProductTemperature(cook, {
          establishmentId: est,
          kind: "coeur_chaud",
          productLabel: "Volaille",
          temperature: "50",
          correctiveAction: "Cuisson prolongée",
        }),
    ],
    [
      "refroidissement_non_conforme",
      "/haccp/",
      async () => {
        const s = await startCooling(cook, {
          establishmentId: est,
          productLabel: "Fond de veau",
          method: "bain_glace",
          temperature: "70",
        });
        await finishCooling(
          cook,
          { id: s.id, temperature: "9", correctiveAction: "Produit jeté" },
          new Date(Date.now() + 140 * 60_000),
        );
        return s;
      },
    ],
    [
      "liste_controle_non_conforme",
      "/haccp/",
      async () => {
        await saveChecklistTemplate(A.ctx, null, {
          establishmentId: est,
          name: "Contrôles cuisine",
          items: ["Frigos relevés", "Poubelles vidées"],
        });
        const [t] = await listChecklistTemplates(A.ctx, est);
        return submitChecklist(cook, {
          templateId: t!.template.id,
          answers: [{ answer: "oui" }, { answer: "non", comment: "Bac plein, vidé à 15 h" }],
        });
      },
    ],
  ];
  it.each(cases)("%s : une alerte par responsable, réglée quand l'écart est clos", async (kind, page, record) => {
    const { id } = await record();
    const sent = await bells(kind);
    expect(new Set(sent.map((b) => b.userId))).toEqual(new Set([A.userId, chefId]));
    expect(sent).toHaveLength(2);
    for (const b of sent) {
      expect(b.href).toContain(page);
      expect(b.title).not.toMatch(/undefined|null|NaN/);
      expect(b.body).toMatch(/^Action indiquée : [^—]/);
    }
    await settleSolvedAlerts();
    expect((await bells(kind)).every((b) => b.readAt === null)).toBe(true);
    const [gap] = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.sourceId, id));
    await closeCorrectiveAction(A.ctx, gap!.id, "Vérifié sur place, conforme après action");
    await settleSolvedAlerts();
    expect((await bells(kind)).every((b) => b.readAt !== null)).toBe(true);
  });
});

describe("documents du salarié", () => {
  const png = () =>
    Buffer.concat([
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
      Buffer.from(Math.random().toString()),
    ]);
  const drop = (employeeId: string, over: Partial<Parameters<typeof uploadEmployeeFileDetailed>[2]> = {}) =>
    uploadEmployeeFileDetailed(A.ctx, employeeId, {
      category: "autre",
      title: "Avertissement du 3 décembre",
      fileName: "piece.png",
      bytes: png(),
      announce: true,
      ...over,
    });

  it("déposé par un responsable : le salarié est prévenu, sans le nom du document (C16-247)", async () => {
    expect((await drop(lina.id, { visibleToEmployee: false })).notice).toBeUndefined();
    expect(await bells("document_disponible")).toHaveLength(0);
    const first = await drop(lina.id);
    expect(first.notice).toBe("prevenu");
    // Plusieurs pièces à la suite : une seule alerte.
    const second = await drop(lina.id, { title: "Fiche de poste" });
    expect(second.notice).toBe("prevenu");
    const sent = await bells("document_disponible");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId: lina.userId, href: "/mon-planning/documents" });
    expect(`${sent[0]!.title} ${sent[0]!.body}`).not.toMatch(/Avertissement/);
    const open = () => bells("document_disponible").then((r) => r.filter((b) => !b.readAt).length);
    await deleteEmployeeFile(A.ctx, first.id);
    await settleSolvedAlerts();
    expect(await open()).toBe(1);
    // Tout a été retiré : l'annonce ne reste pas.
    await deleteEmployeeFile(A.ctx, second.id);
    await settleSolvedAlerts();
    expect(await open()).toBe(0);
  });

  it("sans accès, ou accès retiré : le responsable le sait, personne n'est dit prévenu", async () => {
    expect((await drop(tom)).notice).toBe("sans_acces");
  });

  it("bulletins distribués : le salarié est prévenu ; celui sans accès est nommé (C16-248)", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const who of ["Mme Lina EXEMPLE", "M. Tom FICTIF"]) {
      const p = doc.addPage([595, 842]);
      ["BULLETIN DE PAIE", "Periode du 01/11/2026 au 30/11/2026", "Alertes SAS", who].forEach((l, i) =>
        p.drawText(l, { x: 40, y: 800 - i * 16, size: 11, font }),
      );
    }
    const b = await createPayslipBatch(A.ctx, {
      establishmentId: est,
      fileName: "paie.pdf",
      bytes: await doc.save(),
      today: "2026-12-13",
    });
    const access = async () =>
      Object.fromEntries((await getPayslipBatch(A.ctx, b.id)).employees.map((e) => [e.id, e.hasAccount]));
    expect(await access()).toEqual({ [lina.id]: true, [tom]: false });
    await distributePayslipBatch(A.ctx, b.id, { period: "2026-11", assignments: {} });
    const sent = await bells("bulletin_disponible");
    expect(sent.map((s) => [s.userId, s.title, s.href])).toEqual([
      [lina.userId, "Votre bulletin de paie de novembre 2026 est disponible", "/mon-planning/documents"],
    ]);
    await settleSolvedAlerts();
    expect((await bells("bulletin_disponible"))[0]!.readAt).toBeNull();

    // Accès retiré : la fiche garde l'ancien compte, le bulletin n'est plus lisible pour autant.
    await revokeEmployeeAccess(A.ctx, lina.id);
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, lina.id));
    expect(e!.userId).toBe(lina.userId);
    expect(await access()).toEqual({ [lina.id]: false, [tom]: false });
    const st = await payslipMonthStatus(A.ctx, est, "2026-11");
    expect(st.find((x) => x.employeeId === lina.id)!.hasAccount).toBe(false);
    expect((await drop(lina.id)).notice).toBe("sans_acces");
    expect(
      await db
        .select()
        .from(N)
        .where(and(eq(N.kind, "document_disponible"), isNull(N.readAt))),
    ).toHaveLength(0);
  });
});

describe("accès « HACCP » seul : Mon planning ne s'ouvre pas (C16-249)", () => {
  let zoe: { id: string; userId: string };
  beforeAll(async () => {
    const userId = await createUser({
      email: "zoe@exemple.test",
      displayName: "Zoé",
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "cuisine" });
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Zoé",
      birthName: "Témoin",
      lastName: "Témoin",
      email: "zoe@exemple.test",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Cuisinière",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, id));
    zoe = { id, userId };
  });

  it("planning publié : pas de cloche vers une page refusée, l'e-mail de la fiche est demandé", async () => {
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, zoe.id));
    const send = (emp: typeof e) =>
      sendWeekNotice(db, A.org.id, emp!, {
        monday: "2027-01-04",
        lines: [],
        minutes: 600,
        changed: false,
        changedDays: [],
        cfg: null,
      });
    // Aucune boîte d'envoi reliée : le responsable apprend que cette personne n'est pas prévenue.
    expect(await send(e)).toBe("manque");
    expect(await bells("planning", zoe.userId)).toHaveLength(0);
    // Compte qui ouvre Mon planning : dans la cloche, avec le lien.
    await db.update(schema.employees).set({ userId: cook.userId }).where(eq(schema.employees.id, tom));
    const [t] = await db.select().from(schema.employees).where(eq(schema.employees.id, tom));
    await send(t);
    expect((await bells("planning", cook.userId))[0]!.href).toBe("/mon-planning?date=2027-01-04");
  });

  it("document déposé, bulletin : dit sans accès", async () => {
    const r = await uploadEmployeeFileDetailed(A.ctx, zoe.id, {
      category: "autre",
      title: "Note",
      fileName: "note.pdf",
      bytes: await PDFDocument.create().then((d) => (d.addPage(), d.save())),
      announce: true,
    });
    expect(r.notice).toBe("sans_acces");
    expect(await bells("document_disponible", zoe.userId)).toHaveLength(0);
  });

  it("IBAN changé : elle le sait, sans lien refusé ; un autre salarié garde le sien", async () => {
    for (const u of [zoe.userId, cook.userId])
      await db.transaction((tx) =>
        noticeIbanChange(tx, { organizationId: A.org.id, userId: u, email: null, firstName: "Test" }, "changé"),
      );
    expect((await bells("iban_modifie", zoe.userId)).map((b) => b.href)).toEqual([null]);
    expect((await bells("iban_modifie", cook.userId)).map((b) => b.href)).toEqual(["/mon-planning/moi"]);
  });
});
