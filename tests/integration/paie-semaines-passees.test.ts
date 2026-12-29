/** Préparation de la paie : les semaines d'avant le mois sont gardées par salarié, et suivent chaque changement (C10-167). */
import { sql, type SQL } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { payrollMonth } from "@/lib/services/team/payroll";
import { db, pool, type DB } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lea: string, max: string;
const run = (q: SQL) => db.execute(q);
/** Même base sous un autre objet : jamais gardé. */
const neuf = () => Object.create(db) as DB;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("SemainesPassees");
  const co = await createCompany(A.ctx, { legalName: "Semaines SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Semaines" })).id;
  const mk = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName,
        birthName: "Exemple",
        contract: { kind: "cdi", startDate: "2025-06-01", position: "Chef", weeklyHours: "39", hourlyRateGross: "14" },
      })
    ).id;
  lea = await mk("Léa");
  max = await mk("Max");
  // Du 2 mars au 28 juin : cinq jours de 9 h 30 validés par semaine, soit 47 h 30 (moyenne permise sur 12 semaines : 46 h).
  for (const id of [lea, max])
    await run(sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, validated_at, created_by)
      SELECT ${A.ctx.organizationId}, ${est}, ${id}, 'Cuisine', d::date, '09:00', '18:30', now(), ${A.ctx.userId}
      FROM generate_series('2026-03-02'::date, '2026-06-28'::date, '1 day') d WHERE extract(isodow from d) <= 5`);
});
afterAll(() => pool.end());

const limites = async (dbx?: DB) => {
  const { rows } = await payrollMonth(A.ctx, est, "2026-06", dbx);
  return Object.fromEntries(rows.map((r) => [r.employee.id, r.legalOvers]));
};
/** Lignes de services lues, par requête (la requête d'empreinte ne compte pas). */
async function salariesRelus(f: () => Promise<unknown>) {
  const spy = vi.spyOn(Client.prototype, "query");
  await f();
  const n = spy.mock.calls
    .map((c) => {
      const [q, v] = c as unknown as [string | { text?: string; values?: unknown[] }, unknown[] | undefined];
      return {
        text: typeof q === "string" ? q : (q?.text ?? ""),
        values: (Array.isArray(v) ? v : null) ?? (typeof q === "string" ? [] : (q?.values ?? [])),
      };
    })
    // Seule lecture de services qui commence onze semaines avant le mois.
    .filter((q) => q.text.includes('from "shifts"') && q.values.includes("2026-03-16"))
    .map((q) => [lea, max].filter((id) => q.values.includes(id)).length);
  spy.mockRestore();
  return n;
}

it("gardées à la réouverture, relues pour la seule personne dont une ligne change", async () => {
  expect(await salariesRelus(limites)).toEqual([2]);
  expect(await salariesRelus(limites)).toEqual([]);
  await run(sql`UPDATE shifts SET end_time = '18:35' WHERE employee_id = ${max} AND date = '2026-04-07'`);
  expect(await salariesRelus(limites)).toEqual([1]);
});

it("service, pointage, contrat : le résultat gardé est celui d'une lecture neuve", async () => {
  let avant = JSON.stringify(await limites());
  expect(avant).toContain('"moyenne"');
  const semaine = sql`employee_id = ${lea} AND date BETWEEN '2026-04-06' AND '2026-05-10'`;
  const etapes: [string, SQL][] = [
    ["services supprimés", sql`UPDATE shifts SET no_show = true WHERE ${semaine}`],
    ["services remis", sql`UPDATE shifts SET no_show = false WHERE ${semaine}`],
    ["services plus validés", sql`UPDATE shifts SET validated_at = null WHERE ${semaine}`],
    [
      "pointages ajoutés",
      sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, status, created_by)
        SELECT organization_id, establishment_id, employee_id, k, (date + h)::timestamp at time zone 'Europe/Paris', date, 'borne', 'ok', ${A.ctx.userId}
        FROM shifts, (VALUES ('in', '09:00'::time), ('out', '18:30'::time)) v(k, h) WHERE ${semaine}`,
    ],
    [
      "contrat au forfait en jours",
      sql`UPDATE employee_contracts SET time_measure = 'jours' WHERE employee_id = ${lea}`,
    ],
  ];
  for (const [nom, q] of etapes) {
    await run(q);
    const garde = await limites();
    expect(garde, nom).toEqual(await limites(neuf()));
    const apres = JSON.stringify(garde);
    expect(apres, `${nom} : le résultat aurait dû changer`).not.toBe(avant);
    avant = apres;
  }
});
