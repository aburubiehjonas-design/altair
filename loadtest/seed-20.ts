/** Test de charge LOCAL : N restaurants fictifs (is_demo = true, 20 par défaut), 20 salariés chacun, 31 jours d'activité,
 * un compte par rôle (directeur, chef de cuisine, responsable de salle, salariés « Mon planning »). Jamais en production. */
import "../scripts/env";
import { writeFileSync } from "node:fs";
import { db, pool, schema } from "@/lib/db/pool";
import { eq } from "drizzle-orm";
import { createUser, createSession } from "@/lib/services/core/auth";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { grantEmployeeAccess } from "@/lib/services/team/employee-space";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { punch } from "@/lib/services/team/clock";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { createCleaningPreset } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { cleaningDueOn, recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { EQUIPMENT_KINDS } from "@/lib/haccp/rules";
import { mondayOf } from "@/lib/team/planning";
import { PACK_CODES } from "@/lib/modules/packs";
import { kioskPhoto, tracePhoto, signature } from "./media";

if (process.env.ALTAIR_ENV === "production") throw new Error("Refusé en production");
const N = Number(process.env.N ?? 20),
  DAYS = 31,
  TRACE_DAYS = Number(process.env.TRACE_DAYS ?? 7),
  TRACE_PER_DAY = 12;
const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const POSTES = [
  ["Cuisine", "Chef de cuisine"],
  ["Cuisine", "Second de cuisine"],
  ["Cuisine", "Chef de partie"],
  ["Cuisine", "Commis de cuisine"],
  ["Cuisine", "Commis de cuisine"],
  ["Cuisine", "Plongeur"],
  ["Cuisine", "Plongeur"],
  ["Cuisine", "Pâtissier"],
  ["Salle", "Maître d'hôtel"],
  ["Salle", "Chef de rang"],
  ["Salle", "Chef de rang"],
  ["Salle", "Serveur"],
  ["Salle", "Serveur"],
  ["Salle", "Serveur"],
  ["Salle", "Serveur"],
  ["Salle", "Commis de salle"],
  ["Salle", "Barman"],
  ["Salle", "Barman"],
  ["Salle", "Hôte d'accueil"],
  ["Salle", "Runner"],
];
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
const kp = kioskPhoto(7),
  sg = signature(7);

async function restaurant(i: number) {
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `Restaurant test ${i}`, slug: `charge-${i}`, isDemo: true, modulePacks: [...PACK_CODES] })
    .returning();
  const owner = await createUser({
    email: `charge.${i}@altair.local`,
    displayName: `Gérant test ${i}`,
    password: "ChargeTest2026!",
  });
  await db.insert(schema.memberships).values({ userId: owner, organizationId: org!.id, role: "owner" });
  const ctx: AccessContext = { userId: owner, organizationId: org!.id, role: "owner", establishmentIds: null };
  const co = await createCompany(ctx, { legalName: `Société test ${i} SAS`, legalForm: "SAS" });
  const est = await createEstablishment(ctx, {
    companyId: co.id,
    name: `Restaurant test ${i}`,
    kind: "brasserie",
    city: "Ville fictive",
    postalCode: "75011",
  });
  // Équipe : 20 salariés
  const emps: string[] = [];
  for (let k = 0; k < 20; k++) {
    const [team, position] = POSTES[k]!;
    const e = await createEmployee(ctx, {
      establishmentId: est.id,
      team,
      firstName: `Prénom${k}`,
      birthName: `Test${i}`,
      email: `s${k}.r${i}@exemple.invalid`,
      contract: {
        kind: "cdi",
        startDate: addDays(today, -400),
        position,
        level: "II",
        step: "1",
        weeklyHours: "39",
        hourlyRateGross: "13,50",
      },
    } as never);
    emps.push(e.id);
  }
  // Planning : 6 semaines (4 passées, en cours, suivante), 5 jours, coupure midi/soir
  const mon = mondayOf(today);
  for (let w = -4; w <= 1; w++)
    for (const [k, id] of emps.entries())
      for (let d = 0; d < 7; d++) {
        if ((d + k) % 7 >= 5) continue; // 2 jours de repos décalés
        const day = addDays(mon, w * 7 + d);
        await createShift(ctx, {
          establishmentId: est.id,
          employeeId: id,
          date: day,
          startTime: "10:00",
          endTime: "15:00",
        } as never);
        await createShift(ctx, {
          establishmentId: est.id,
          employeeId: id,
          date: day,
          startTime: "18:30",
          endTime: "23:00",
        } as never);
      }
  log(`R${i} équipe + planning`);
  // HACCP : 6 équipements, plan de nettoyage
  const eqs = [] as string[];
  for (const [n, kind] of [
    ["Frigo 1", "refrigerateur"],
    ["Frigo 2", "refrigerateur"],
    ["Chambre froide", "chambre_positive"],
    ["Congélateur", "congelateur"],
    ["Saladette", "saladette"],
    ["Vitrine", "vitrine"],
  ] as const)
    eqs.push(
      (
        await saveEquipment(ctx, null, {
          establishmentId: est.id,
          name: n,
          kind,
          location: "Cuisine",
          tempMin: EQUIPMENT_KINDS.find((x) => x.code === kind)!.min,
          tempMax: EQUIPMENT_KINDS.find((x) => x.code === kind)!.max,
        } as never)
      ).id,
    );
  await createCleaningPreset(ctx, est.id);
  // Fournisseurs et produits (8 × 25)
  const sups: { id: string; items: string[] }[] = [];
  for (let s = 0; s < 8; s++) {
    const sup = await createSupplier(ctx, { name: `Fournisseur ${s} R${i}` } as never);
    const rows = await db
      .insert(schema.purchaseItems)
      .values(
        Array.from({ length: 25 }, (_, p) => ({
          organizationId: org!.id,
          name: `Produit ${s}-${p} R${i}`,
          unit: "kg" as const,
          category: "food",
        })),
      )
      .returning({ id: schema.purchaseItems.id });
    for (const r of rows)
      await saveOffer(ctx, {
        itemId: r.id,
        supplierId: sup.id,
        priceHt: "4,20",
        contentQuantity: "1",
        contentUnit: "kg",
        priceDate: today,
      });
    sups.push({ id: sup.id, items: rows.map((r) => r.id) });
  }
  log(`R${i} HACCP + achats prêts`);
  // 31 jours d'activité
  for (let back = DAYS; back >= 1; back--) {
    const day = addDays(today, -back);
    for (const [k, id] of emps.entries()) {
      if ((new Date(day).getUTCDay() + k) % 7 >= 5) continue;
      for (const [kind, hh] of [
        ["in", "09:55"],
        ["out", "15:05"],
        ["in", "18:25"],
        ["out", "23:05"],
      ] as const)
        await punch(ctx, { establishmentId: est.id, employeeId: id, kind }, at(day, hh), undefined, kp, {
          signature: sg,
        });
    }
    for (const hh of ["08:00", "17:00"])
      await recordTemperatures(
        ctx,
        {
          establishmentId: est.id,
          entries: eqs.map((e, n) => ({ equipmentId: e, temperature: n === 3 ? "-20" : "3" })),
        },
        undefined,
        at(day, hh),
      );
    if (back <= TRACE_DAYS)
      for (let n = 0; n < TRACE_PER_DAY; n++)
        await recordTrace(
          ctx,
          {
            establishmentId: est.id,
            productLabel: `Produit entamé ${n}`,
            usage: "ouverture",
            lotNumber: `L${back}${n}`,
            dlc: addDays(today, 5),
          } as never,
          tracePhoto(i * 1000 + back * 20 + n),
        );
    // 3 commandes par jour, reçues
    for (let o = 0; o < 3; o++) {
      const sup = sups[(back * 3 + o) % sups.length]!;
      const ord = await createOrder(ctx, { establishmentId: est.id, supplierId: sup.id, expectedDate: day });
      await saveOrderDraft(ctx, ord.id, {
        expectedDate: day,
        lines: sup.items.slice(0, 12).map((it) => ({ itemId: it, amount: "3", unitPriceHt: "4.20" })),
      });
      await sendOrder(ctx, ord.id);
      const full = await getOrder(ctx, ord.id);
      await receiveOrder(ctx, ord.id, {
        receivedDate: day,
        lines: full!.lines.map((l) => ({ lineId: l.line.id, receivedQuantity: "3", receivedUnitPriceHt: "4.20" })),
      });
    }
  }
  const due = await cleaningDueOn(ctx, est.id, today);
  await recordCleaning(ctx, { establishmentId: est.id, taskIds: due.slice(0, 12).map((t) => t.task.id) });
  log(`R${i} 31 jours d'activité`);
  // Comptes par rôle : chef de cuisine (HACCP + Commande + Mon planning), responsable de salle (RH et planning), 18 salariés (Mon planning).
  const PW = "ChargeSalarie2026!";
  const roles: { emp: string; parts: string[] }[] = emps.map((emp, k) => ({
    emp,
    parts: k === 0 ? ["haccp", "commande", "planning"] : k === 8 ? ["rh"] : ["planning", "pointeuse"].slice(0, 1),
  }));
  for (const r of roles) await grantEmployeeAccess(ctx, r.emp, db, r.parts, PW);
  const linked = await db
    .select({ id: schema.employees.id, userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.organizationId, org!.id));
  const userOf = new Map(linked.map((x) => [x.id, x.userId!]));
  const tok = async (u: string) => (await createSession(u, { ip: "127.0.0.1", userAgent: "loadtest" })).token;
  const chefToken = await tok(userOf.get(emps[0]!)!),
    salleToken = await tok(userOf.get(emps[8]!)!);
  const staffTokens: string[] = [];
  for (let k = 0; k < 20; k++) if (k !== 0 && k !== 8) staffTokens.push(await tok(userOf.get(emps[k]!)!));
  // Finance : Pennylane en mode fictif (ALTAIR_PENNYLANE_TRANSPORT=mock), aucune requête réseau.
  if (process.env.ALTAIR_PENNYLANE_TRANSPORT === "mock")
    await savePennylaneToken(ctx, est.id, `mockloadtesttoken${i}abcdefghij`).catch((e) =>
      log(`R${i} Pennylane fictif : ${e.message}`),
    );
  const s = await createSession(owner, { ip: "127.0.0.1", userAgent: "loadtest" });
  return {
    i,
    org: org!.id,
    est: est.id,
    owner,
    token: s.token,
    chefToken,
    salleToken,
    staffTokens,
    emps,
    eqs,
    sups: sups.map((x) => ({ id: x.id, items: x.items.slice(0, 12) })),
  };
}

async function main() {
  const out: unknown[] = [];
  const C = Number(process.env.C ?? 6);
  let next = 1;
  await Promise.all(
    Array.from({ length: C }, async () => {
      while (next <= N) {
        const i = next++;
        out.push(await restaurant(i));
      }
    }),
  );
  writeFileSync("loadtest/restaurants.json", JSON.stringify(out, null, 1));
  log("terminé");
}
main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
