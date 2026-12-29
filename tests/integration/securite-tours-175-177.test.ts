/** Audit 360°, chantier 06, tours 175 à 177 : noms longs dans la cloche, réparation gratuite. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { buildCostReport } from "@/lib/maintenance/rules";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { costLines } from "@/lib/services/compliance/maintenance-couts";
import { addQuote, withdrawQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice } from "@/lib/services/compliance/maintenance-factures";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const now = new Date();
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Longs");
  const co = await createCompany(A.ctx, { legalName: "Longs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Longs" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-376 : une action au nom long est coupée entre deux mots, et la suivante reste nommée", async () => {
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
  const long = "remplacer le revêtement de sol antidérapant ".repeat(4).trim();
  for (const [plannedAction, due] of [
    [long, -9],
    ["former les nouveaux aux coupures", -3],
    [`${long} en salle`, 5],
  ] as const)
    await saveDuerpRisk(A.ctx, {
      unitId: unit.id,
      hazard: "chute",
      situation: plannedAction,
      gravity: 2,
      probability: 2,
      plannedAction,
      actionDue: day(due),
    });
  expect(await runSafetyReminders(now, 11)).toBe(1);
  const N = schema.notifications;
  const [n] = await db
    .select({ body: N.body })
    .from(N)
    .where(and(eq(N.userId, A.ctx.userId), eq(N.kind, "securite_a_jour")));
  expect(n!.body).toContain("former les nouveaux aux coupures");
  const words = new Set([...long.split(" "), "en", "salle"]);
  const cuts = [...n!.body!.matchAll(/(\S+) …/g)].map((m) => m[1]!);
  expect(cuts).toHaveLength(2);
  for (const w of cuts) expect(words).toContain(w);
});

it("C06-377 : une réparation gratuite (0 € TTC) n'est pas une facture « sans montant HT »", async () => {
  const oven = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Four",
    kind: "four",
    tempTracked: false,
  });
  const issue = await reportIssue(A.ctx, { equipmentId: oven.id, title: "Porte cassée", severity: "genant" }, null);
  await attachInvoice(A.ctx, { issueId: issue.id, amountTtc: "0", repairer: "Chaud Fictif" }, null, now);
  const today = day(0);
  const { total } = buildCostReport(Number(today.slice(0, 4)), await costLines(A.ctx, est, today, today));
  expect(total).toMatchObject({ totalHt: "0.00", count: 1, ttcOnlyCount: 0 });
});

it("C06-378 : le motif d'un devis retiré est gardé en entier, jusqu'aux 500 caractères du formulaire", async () => {
  const fridge = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Frigo",
    kind: "refrigerateur",
    tempTracked: false,
  });
  const issue = await reportIssue(A.ctx, { equipmentId: fridge.id, title: "Joint usé", severity: "genant" }, null);
  const quote = await addQuote(A.ctx, { issueId: issue.id, repairer: "Froid Fictif", amountHt: "90" }, null, now);
  const reason = `${"mauvais montant ".repeat(33)}fin`.slice(0, 500);
  await withdrawQuote(A.ctx, { id: quote.id, reason }, now);
  const Q = schema.maintenanceQuotes;
  const [row] = await db.select({ note: Q.decisionNote }).from(Q).where(eq(Q.id, quote.id));
  expect(row!.note).toBe(`Retiré : ${reason}`);
});
