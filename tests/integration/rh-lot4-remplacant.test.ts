/** Audit RH v0.610, lot 4 (v0.633) : « Trouver un remplaçant » pour un shift. Données fictives uniquement. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { moveShift } from "@/lib/services/team/planning-rapide";
import { suggestReplacements } from "@/lib/services/team/planning-remplacant";

let A: Awaited<ReturnType<typeof makeTenant>>;
let a1: string, a2: string, b1: string;
const ids: Record<string, string> = {};
const c = (weeklyHours: string) => ({
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours,
  hourlyRateGross: "13",
});
const shift = (est: string, emp: string | null, date: string, startTime: string, endTime: string, team = "Salle") =>
  createShift(A.ctx, { establishmentId: est, employeeId: emp, team, date, startTime, endTime, breakMinutes: 0 });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Remplacant");
  const co = await createCompany(A.ctx, { legalName: "Société A" });
  const other = await createCompany(A.ctx, { legalName: "Société B" });
  a1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A1" })).id;
  a2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A2" })).id;
  b1 = (await createEstablishment(A.ctx, { companyId: other.id, name: "Resto B1" })).id;
  for (const [k, est, team, h] of [
    ["ana", a1, "Salle", "35"], // titulaire du shift, absente
    ["bea", a1, "Salle", "35"], // déjà 40 h : le shift la pousse à 46 h, mais 11 h de repos cassées
    ["cyd", a1, "Salle", "35"], // libre : le meilleur choix
    ["dan", a1, "Cuisine", "35"], // libre, autre équipe
    ["eli", a1, "Salle", "24"], // temps partiel déjà à 24 h : heures complémentaires
    ["fay", a2, "Salle", "35"], // autre restaurant, même société : prêt possible
    ["gus", b1, "Salle", "35"], // autre société : jamais proposé
    ["hal", a1, "Salle", "35"], // en congé ce jour : écarté
  ] as const)
    ids[k] = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team,
        firstName: k,
        birthName: "Fictif",
        contract: c(h),
      } as never)
    ).id;
  for (const d of ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14"])
    await shift(a1, ids.bea!, d, "10:00", "20:00");
  await shift(a1, ids.bea!, "2027-01-15", "08:00", "12:00");
  for (const d of ["2027-01-11", "2027-01-12", "2027-01-13"]) await shift(a1, ids.eli!, d, "10:00", "18:00");
  await setAbsence(A.ctx, { employeeId: ids.hal!, date: "2027-01-14", kind: "conge_paye", part: "journee" } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("trouver un remplaçant", () => {
  it("classe sans alerte d'abord, même équipe d'abord ; écarte l'absent et l'autre société", async () => {
    const s = await shift(a1, ids.ana!, "2027-01-14", "21:00", "23:30");
    const r = await suggestReplacements(A.ctx, s.id);
    const names = r.suggestions.map((x) => x.name.split(" ")[0]);
    expect(names[0]).toBe("cyd");
    expect(names).not.toContain("ana");
    expect(names).not.toContain("hal");
    expect(names).not.toContain("gus");
    const byName = Object.fromEntries(r.suggestions.map((x) => [x.name.split(" ")[0], x]));
    expect(byName.dan?.level).toBe("ok");
    expect(names.indexOf("cyd")).toBeLessThan(names.indexOf("dan"));
    expect(byName.fay?.loanFrom).toBe("Resto A2");
    // bea : 20:00 la veille… et 08:00 le lendemain après 23:30 → moins de 11 h de repos (rouge).
    expect(byName.bea?.level).toBe("danger");
    expect(byName.eli?.level === "warning" || byName.eli?.level === "danger").toBe(true);
    expect(byName.eli?.added.some((a: { message: string }) => /complémentaires/i.test(a.message))).toBe(true);
  });

  it("extra : jamais les règles du temps partiel, au planning comme pour un remplacement (C02-268)", async () => {
    const hire = async (firstName: string, kind: string, weeklyHours: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: a1,
          team: "Bar",
          firstName,
          birthName: "Fictif",
          // Poste du bar : dès le premier jour du contrat, l'équipe suit le poste (« Serveur » donnerait « Salle »).
          contract: {
            ...c(weeklyHours),
            position: "Barman",
            kind,
            startDate: "2027-02-01",
            endDate: "2027-02-28",
            cddReason: "usage",
          },
        } as never)
      ).id;
    const extra = await hire("Ivo", "extra", "20");
    const partial = await hire("Jade", "cdd", "20");
    for (const id of [extra, partial])
      for (const d of ["2027-02-08", "2027-02-09", "2027-02-10"]) await shift(a1, id, d, "10:00", "17:30");
    const w = await getWeek(A.ctx, a1, "2027-02-08");
    const about = (id: string) =>
      w.alerts.filter((x) => x.employeeId === id && /temps partiel|complémentaires/i.test(x.message));
    expect(about(partial)).not.toHaveLength(0);
    expect(about(extra)).toEqual([]);
    const s = await shift(a1, null, "2027-02-11", "10:00", "15:00", "Bar");
    const r = await suggestReplacements(A.ctx, s.id);
    const added = (n: string) =>
      r.suggestions.find((x) => x.name.startsWith(n))?.added.some((x) => /partiel|complémentaires/i.test(x.message));
    expect(added("Ivo")).toBe(false);
  });

  it("« Lui donner » : le shift change de salarié avec les contrôles habituels", async () => {
    const s = await shift(a1, ids.ana!, "2027-01-16", "11:00", "15:00");
    const best = (await suggestReplacements(A.ctx, s.id)).suggestions[0]!;
    await moveShift(A.ctx, s.id, { employeeId: best.id });
    const w = await getWeek(A.ctx, a1, "2027-01-11");
    expect(w.rows.find((x) => x.employee.id === best.id)?.shifts.some((x) => x.id === s.id)).toBe(true);
  });
});
