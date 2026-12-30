/**
 * Audit 360° RH (tour 71) : suites de gestes tirées au hasard sur les contrats (avenant, correction, suppression, fin). Quel
 * que soit l'ordre, deux contrats ne se recouvrent jamais, un avenant suit la version qu'il modifie sans trou, et supprimer un
 * avenant rend le contrat tel qu'il était.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { withAgreedEnds } from "@/lib/services/team/contract-terms";
import { createEmployee } from "@/lib/services/team/team";
import { TeamError } from "@/lib/services/team/team-commun";
import { addContract, correctContract, deleteContract, endContract } from "@/lib/services/team/team-contrats";
import { addDays } from "@/lib/team/planning";
import { jourParis } from "@/lib/format/date-heure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
/** Tirage reproductible. */
let seed = Number(process.env.GRAINE ?? 20261226);
const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const C = schema.employeeContracts;
const start = addDays(jourParis(), 30);
const day = (n: number) => addDays(start, n);
const base = { position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" } as const;
const terms = (cdd: boolean, from: string, to: string) =>
  cdd
    ? { ...base, kind: "cdd" as const, cddReason: "accroissement", startDate: from, endDate: to }
    : { ...base, kind: "cdi" as const, startDate: from };
const read = (id: string) => db.select().from(C).where(eq(C.employeeId, id)).orderBy(C.startDate);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Contrats");
  const co = await createCompany(A.ctx, { legalName: "Contrats SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Contrats Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("trente suites de gestes : ni recouvrement, ni trou, ni terme perdu", async () => {
  const done = { avenant: 0, correction: 0, suppression: 0, fin: 0, refus: 0 };
  for (let i = 0; i < 30; i++) {
    const cdd = pick(2) === 0;
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: `Nora${i}`,
      birthName: "Exemple",
      contract: terms(cdd, start, day(120)),
    });
    /** Terme convenu de chaque version, suivi à côté : ce que le directeur a saisi, jamais la veille d'un avenant. */
    const agreed = new Map<string, string | null>([[(await read(id))[0]!.id, cdd ? day(120) : null]]);
    const trail: string[] = [];
    for (let g = 0; g < 8; g++) {
      const list = await read(id);
      const last = list.at(-1)!;
      const gesture = pick(5);
      const from = addDays(last.startDate, 1 + pick(25));
      const to = addDays(from, 5 + pick(150));
      try {
        if (gesture <= 1) {
          const row = await addContract(A.ctx, id, { ...terms(cdd, from, to), amendsId: last.id });
          // Un départ déjà saisi reste vrai après l'avenant (C02-336).
          agreed.set(row.id, cdd ? to : last.endReason ? last.endDate : null);
          trail.push(`avenant ${from} → ${to}`);
          done.avenant++;
        } else if (gesture === 2) {
          const target = list[pick(list.length)]!;
          const end = addDays(target.startDate, 10 + pick(150));
          const shifted = addDays(target.startDate, pick(3));
          await correctContract(A.ctx, target.id, { ...terms(cdd, shifted, end), reason: "erreur de saisie" });
          // Une version suivie d'un avenant garde son terme : seule la dernière en change.
          if (target.id === last.id) agreed.set(target.id, cdd ? end : null);
          trail.push(`correction ${target.id === last.id ? "dernière" : "ancienne"} ${shifted} → ${end}`);
          done.correction++;
        } else if (gesture === 3 && list.length > 1) {
          await deleteContract(A.ctx, last.id, "saisi par erreur");
          const [end, reason] = [last.endDate, last.endReason];
          agreed.delete(last.id);
          // Un départ saisi sur l'avenant reste vrai sans lui.
          if (reason) agreed.set(last.amendsId!, end);
          trail.push("suppression");
          done.suppression++;
        } else if (gesture === 4 && pick(3) === 0) {
          const end = addDays(last.startDate, pick(60));
          await endContract(A.ctx, last.id, { endDate: end, endReason: "demission" });
          agreed.set(last.id, end);
          trail.push(`départ ${end}`);
          done.fin++;
        }
      } catch (e) {
        if (!(e instanceof TeamError)) throw e;
        done.refus++;
      }
      const now = await read(id);
      const told = `suite ${i} (${cdd ? "CDD" : "CDI"}) : ${trail.join(" ; ")}`;
      now.forEach((v, k) => {
        const next = now[k + 1];
        if (!next) return;
        expect([told, next.amendsId, v.endDate, v.endReason]).toEqual([
          told,
          v.id,
          addDays(next.startDate, -1),
          "avenant",
        ]);
      });
      const kept = await withAgreedEnds(A.org.id, now);
      expect([told, kept.map((v) => v.endDate)]).toEqual([told, now.map((v) => agreed.get(v.id))]);
    }
  }
  expect(Math.min(done.avenant, done.correction, done.suppression, done.fin)).toBeGreaterThan(5);
}, 120_000);
