/**
 * Audit 360° RH (tour 169) : suites de gestes tirées au hasard avec des avenants temporaires, des signatures et des départs.
 * À chaque étape : versions bout à bout, retour fidèle au contrat d'origine, geste défait sans trace, et toujours une issue
 * pour enregistrer un départ. Données fictives ; `GRAINE=n` pour un autre tirage.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { rectifyContract } from "@/lib/services/team/employee-file";
import { createEmployee } from "@/lib/services/team/team";
import { TeamError } from "@/lib/services/team/team-commun";
import { addContract, correctContract, deleteContract, endContract } from "@/lib/services/team/team-contrats";
import { isReturn, returnedTerms, temporary } from "@/lib/team/hr";
import { addDays } from "@/lib/team/planning";
import { jourParis } from "@/lib/format/date-heure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
let seed = Number(process.env.GRAINE ?? 20261230);
const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const C = schema.employeeContracts;
const start = addDays(jourParis(), 30);
const read = (id: string, dbx: Pick<DB, "select"> = db) =>
  dbx.select().from(C).where(eq(C.employeeId, id)).orderBy(C.startDate);
type Version = Awaited<ReturnType<typeof read>>[number];
const picture = (v: Version[]) =>
  v.map((c) => [c.id, c.startDate, c.endDate, c.endReason, c.amendsId, returnedTerms(c)]);
const some = () => ({
  position: "Serveur",
  weeklyHours: ["30", "35", "39"][pick(3)]!,
  hourlyRateGross: ["13", "14", "15"][pick(3)]!,
});
class Undo extends Error {}
/** Joue le geste puis l'annule ; rend l'erreur, ou null s'il est accepté. */
async function tryOut(f: (tx: DB) => Promise<unknown>): Promise<string | null> {
  try {
    await db.transaction(async (tx) => {
      await f(tx as unknown as DB);
      throw new Undo();
    });
  } catch (e) {
    if (e instanceof Undo) return null;
    if (e instanceof TeamError) return e.message;
    throw e;
  }
  return null;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avenants au hasard");
  const co = await createCompany(A.ctx, { legalName: "Avenants SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Avenants Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

const sign = (employeeId: string, contractId: string, n: number) =>
  db.insert(schema.signatureRequests).values({
    ...{ organizationId: A.org.id, establishmentId: est, employeeId, contractId, kind: "avenant", status: "signe" },
    ...{ title: "Avenant", fileName: "a.pdf", documentPdf: Buffer.from("f"), documentSha256: "0".repeat(64) },
    ...{ signerEmail: "x@example.test", employerName: "F", tokenHash: `t${contractId}${n}`, createdBy: A.ctx.userId },
    expiresAt: new Date("2030-01-01"),
  } as never);

it("suites de gestes avec avenants temporaires : rien ne se recouvre, tout se défait, un départ s'enregistre toujours", async () => {
  const done = { avenant: 0, temporaire: 0, pendant: 0, correction: 0, rectification: 0, suppression: 0, signature: 0 };
  for (let i = 0; i < Number(process.env.SUITES ?? 25); i++) {
    const cdd = pick(3) === 0;
    const term = cdd ? addDays(start, 300) : null;
    const kind = cdd ? { kind: "cdd", cddReason: "accroissement", endDate: term } : { kind: "cdi" };
    const { id } = await createEmployee(A.ctx, {
      ...{ establishmentId: est, team: "Salle", firstName: `Hasard${i}`, birthName: "Exemple" },
      contract: { ...some(), ...kind, startDate: start },
    } as never);
    const trail: string[] = [];
    const signed = new Set<string>();
    for (let g = 0; g < 9; g++) {
      const list = await read(id);
      const before = picture(list);
      const v = list[pick(list.length)]!;
      const from = addDays(v.startDate, 1 + pick(25));
      const until = addDays(from, 5 + pick(40));
      const gesture = pick(7);
      let note = "";
      try {
        if (gesture <= 2) {
          const during = temporary(v, list) !== null;
          const temp = gesture > 0 && !during;
          const row = await addContract(A.ctx, id, {
            ...{ ...some(), ...kind, startDate: from, amendsId: v.id },
            ...(temp ? { temporaryUntil: until } : {}),
          } as never);
          note = `${temp ? "temporaire" : "avenant"} ${from}${temp ? ` → ${until}` : ""}`;
          done[during ? "pendant" : temp ? "temporaire" : "avenant"]++;
          // Défait dans l'ordre inverse, tout redevient comme avant.
          let after: unknown;
          const undone = await tryOut(async (tx) => {
            const added = temporary(row, await read(id, tx))?.back;
            if (temp && added) await deleteContract(A.ctx, added.id, "essai", tx);
            await deleteContract(A.ctx, row.id, "essai", tx);
            after = picture(await read(id, tx));
          });
          expect([trail, note, undone, after]).toEqual([trail, note, null, before]);
        } else if (gesture === 3) {
          const to = addDays(v.startDate, pick(4));
          await correctContract(A.ctx, v.id, {
            ...{ ...some(), ...kind, startDate: to, reason: "erreur de saisie" },
            ...(cdd ? { endDate: v.endDate ?? term } : {}),
          } as never);
          note = `correction du ${v.startDate} au ${to}`;
          done.correction++;
        } else if (gesture === 4) {
          await rectifyContract(A.ctx, v.id, {
            ...{
              position: pick(2) ? "Barman" : "Serveur",
              category: "employe",
              timeMeasure: "heures",
              reason: "faute",
            },
            ...(cdd ? { cddReason: "accroissement" } : {}),
          } as never);
          note = `rectification du ${v.startDate}`;
          done.rectification++;
        } else if (gesture === 5 && list.length > 1) {
          await deleteContract(A.ctx, v.id, "saisi par erreur");
          note = `suppression du ${v.startDate}`;
          done.suppression++;
        } else if (v.amendsId && !isReturn(v, list) && !signed.has(v.id) && pick(2)) {
          await sign(id, v.id, g);
          signed.add(v.id);
          note = `signature du ${v.startDate}`;
          done.signature++;
        }
      } catch (e) {
        if (!(e instanceof TeamError || e instanceof ZodError)) throw e;
        // Refusé : rien n'a bougé.
        expect([trail, e.message, picture(await read(id))]).toEqual([trail, e.message, before]);
      }
      if (note) trail.push(note);
      const now = await read(id);
      // Contrat d'origine corrigé ou rectifié : un retour fidèle le reste. Seul un geste sur le retour lui-même le change.
      if (gesture === 3 || gesture === 4)
        for (const back of list.filter((c) => c.id !== v.id && isReturn(c, list)))
          expect([
            trail,
            back.startDate,
            isReturn(
              now.find((c) => c.id === back.id)!,
              now,
            ),
          ]).toEqual([...[trail, back.startDate, true]]);
      now.forEach((c, k) => {
        const next = now[k + 1];
        if (next)
          expect([trail, next.amendsId, c.endDate, c.endReason]).toEqual([
            ...[trail, c.id, addDays(next.startDate, -1), "avenant"],
          ]);
        else expect([trail, c.endDate, c.endReason]).toEqual([trail, term, null]);
      });
      // Départ un jour quelconque, depuis une version quelconque : accepté, ou l'avenant nommé se supprime vraiment.
      const last = addDays(now[0]!.startDate, pick(200));
      const seen = now[pick(now.length)]!;
      const leave = async (tx: DB) => {
        for (let n = 0; n < 20; n++) {
          const list = await read(id, tx);
          const asked = list.find((c) => c.id === seen.id) ?? list.at(-1)!;
          try {
            const root = asked.startDate <= last ? asked : list.filter((c) => c.startDate <= last).at(-1)!;
            await endContract(A.ctx, root.id, { endDate: last, endReason: "demission" }, tx);
            const left = await read(id, tx);
            expect([trail, left.at(-1)!.endDate, left.at(-1)!.endReason]).toEqual([trail, last, "demission"]);
            expect(left.slice(0, -1).every((c, k) => c.endDate! < left[k + 1]!.startDate)).toBe(true);
            return;
          } catch (e) {
            if (!(e instanceof TeamError) || !/supprimez d'abord cet avenant/.test(e.message)) throw e;
            const day = e.message
              .match(/le (\d\d)\/(\d\d)\/(\d{4})/)!
              .slice(1)
              .reverse()
              .join("-");
            const named = list.find((c) => c.startDate === day)!;
            // Suivi de son retour : le retour d'abord, comme l'écran le demande.
            const back = temporary(named, list)?.back;
            if (back?.amendsId === named.id && temporary(named, list)!.since === day)
              await deleteContract(A.ctx, back.id, "part avant", tx);
            await deleteContract(A.ctx, named.id, "part avant", tx);
          }
        }
        throw new Error("départ jamais enregistré");
      };
      expect([trail, last, await tryOut(leave)]).toEqual([trail, last, null]);
    }
  }
  if (process.env.GRAINE) console.info(done);
  expect(Math.min(...Object.values(done))).toBeGreaterThan(2);
}, 300_000);
