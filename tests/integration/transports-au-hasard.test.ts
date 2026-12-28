/**
 * Audit 360° RH (tour 61) : titres de transport tirés au hasard (doublons, même fichier déposé deux fois, refus, mutation).
 * Le tableau Navigo et l'export de paie donnent le même texte, pour chaque salarié, chaque mois et chaque restaurant.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { createEmployee } from "@/lib/services/team/team";
import { addPass, transportBoard } from "@/lib/services/team/transport";
import { myTransport } from "@/lib/services/team/transport-salarie";
import { monthLast } from "@/lib/team/transport";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-20";
const MONTHS = ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, est2: string;
const emps: string[] = [];
/** Tirage reproductible. */
let seed = Number(process.env.GRAINE ?? 20261225);
const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const pdf = (n: string) => ({ fileName: `${n}.pdf`, bytes: new TextEncoder().encode(`%PDF-1.4\n% ${n}\n%%EOF`) });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Titres");
  const co = await createCompany(A.ctx, { legalName: "Titres SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Titres Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Titres Lyon" })).id;
  const [group] = await db.insert(schema.establishmentGroups).values({ name: "Groupe Titres" }).returning();
  await db
    .insert(schema.establishmentGroupEstablishments)
    .values([est, est2].map((establishmentId) => ({ groupId: group!.id, establishmentId })));
  for (let i = 0; i < 8; i++) {
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: `Titre${String.fromCharCode(65 + i)}`,
      birthName: "Fictif",
      email: `titre${i}@exemple.test`,
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: i % 3 ? "35" : "12",
        hourlyRateGross: "13",
      },
    });
    emps.push(id);
    for (const m of MONTHS)
      for (let k = pick(3); k > 0; k--) {
        const kind = (["navigo_mois", "navigo_mois", "velo_public", "train_abonnement"] as const)[pick(4)]!;
        // Trois fichiers seulement par salarié : le même justificatif revient souvent, parfois pour un autre mois.
        await addPass(
          A.ctx,
          id,
          {
            kind,
            amount: ["90.80", "37.20", "61.15"][pick(3)]!,
            coverStart: `${m}-01`,
            coverEnd: kind === "velo_public" ? "2027-06-30" : monthLast(m),
            verified: pick(4) > 0,
          },
          pick(4) ? pdf(`${id}-${pick(3)}`) : null,
        );
      }
    // Un sur quatre change de restaurant en cours de période.
    if (i % 4 === 1) await transferEmployee(A.ctx, id, { targetEstablishmentId: est2, date: "2026-10-12" });
  }
}, 60_000);
afterAll(async () => {
  await pool.end();
});

it("même montant dans le tableau et dans l'export de paie, mois par mois", async () => {
  let paid = 0;
  for (const month of MONTHS) {
    const seen = new Map<string, number>();
    for (const e of [est, est2]) {
      const board = await transportBoard(A.ctx, e, month, TODAY);
      const export_ = await monthCloseView(A.ctx, e, month);
      const text = (id: string) => export_.rows.find((r) => r.employeeId === id)?.values.transport ?? "";
      for (const r of board.rows) {
        seen.set(r.employeeId, (seen.get(r.employeeId) ?? 0) + 1);
        expect([month, r.name, text(r.employeeId)]).toEqual([month, r.name, r.payrollDetail ?? ""]);
        if (r.payrollDetail) paid++;
      }
      // Rien dans l'export qui ne soit pas au tableau.
      const extra = export_.rows.filter(
        (r) => r.values.transport && !board.rows.some((b) => b.employeeId === r.employeeId),
      );
      expect([month, extra.map((r) => r.name)]).toEqual([month, []]);
    }
    // Chacun dans un seul restaurant : celui de la fin du mois.
    expect(emps.map((id) => seen.get(id))).toEqual(emps.map(() => 1));
  }
  expect(paid).toBeGreaterThan(5);
});

it("même montant dans Mon espace que dans le tableau du mois", async () => {
  const rows = [
    ...(await transportBoard(A.ctx, est, "2026-12", TODAY)).rows,
    ...(await transportBoard(A.ctx, est2, "2026-12", TODAY)).rows,
  ];
  for (const id of emps) {
    const g = await grantEmployeeAccess(A.ctx, id);
    const s = await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.9", userAgent: "vitest" });
    const mine = await myTransport((await loadAccessContext(s.userId, A.org.id))!, TODAY);
    const r = rows.find((x) => x.employeeId === id)!;
    expect([r.name, mine.perMonth]).toEqual([r.name, r.payroll]);
  }
});
