/** Une page ne pose pas deux fois la même question à la base (C12-318). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** `cache` de React, un seul affichage à la fois ; `partage` éteint : chaque appel lit la base, comme avant. */
const { affichage, cache } = vi.hoisted(() => {
  let garde = new Map<unknown, unknown>(),
    partage = true;
  return {
    affichage: (oui: boolean) => {
      garde = new Map();
      partage = oui;
    },
    cache: (f: (...a: unknown[]) => unknown) => {
      // Seule la mémoire de `parAffichage` (sans argument) est imitée ici.
      if (f.length) return f;
      return () => {
        if (!partage) return f();
        if (!garde.has(f)) garde.set(f, f());
        return garde.get(f);
      };
    },
  };
});
vi.mock("react", async (vrai) => ({ ...(await vrai<typeof import("react")>()), cache }));
vi.mock("server-only", () => ({}));

import { Client } from "pg";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { openDaysOf } from "@/lib/services/haccp/haccp-jours-ouverts";
import { routineStats } from "@/lib/services/haccp/haccp-routines";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2027-01-12T18:30:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>;
const ests: string[] = [];

/** Questions posées pendant `lire`, réglages de connexion exclus, et combien de fois chacune. */
async function questions(lire: () => Promise<unknown>) {
  const vues = new Map<string, number>(),
    vraie = Client.prototype.query;
  const espion = vi.spyOn(Client.prototype, "query").mockImplementation(function (this: Client, ...args: unknown[]) {
    const [q, v] = args as [string | { text: string; values?: unknown[] }, unknown[]?];
    const texte = typeof q === "string" ? q : q.text;
    if (/^\s*select/i.test(texte)) {
      const cle = `${texte} ${JSON.stringify((typeof q === "string" ? v : (v ?? q.values)) ?? [])}`;
      vues.set(cle, (vues.get(cle) ?? 0) + 1);
    }
    return (vraie as (...a: unknown[]) => unknown).apply(this, args);
  } as never);
  try {
    return { rendu: await lire(), vues };
  } finally {
    espion.mockRestore();
  }
}
const TABLES = [
  "haccp_day_settings",
  "automation_settings",
  "reputation_policies",
  "reservation_exceptions",
  "integration_connections",
  "organizations",
  "shifts",
];
const enDouble = (vues: Map<string, number>) =>
  [...vues].filter(([q, n]) => n > 1 && TABLES.some((t) => q.includes(` from "${t}"`))).map(([q, n]) => `${n} × ${q}`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lectures", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Lectures SAS" });
  for (const name of ["Midi", "Soir", "Terrasse"])
    ests.push((await createEstablishment(A.ctx, { companyId: co.id, name })).id);
  // Chaque restaurant a ses réglages : un mélange entre deux restaurants se verrait.
  await db.insert(schema.haccpDaySettings).values([
    { establishmentId: ests[0]!, organizationId: A.ctx.organizationId, closedWeekdays: [1] },
    { establishmentId: ests[1]!, organizationId: A.ctx.organizationId, closedWeekdays: [0], defaultDueBy: "17:00" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("une page ne relit pas ce qu'elle vient de lire", () => {
  it("accueil de trois restaurants : mêmes tâches, sans question posée deux fois", async () => {
    const lire = () => homeTodo(A.ctx, ["haccp", "rh", "achats", "marketing"], NOW);
    affichage(false);
    const avant = await questions(lire);
    affichage(true);
    const apres = await questions(lire);
    expect(apres.rendu).toEqual(avant.rendu);
    expect(enDouble(avant.vues).length).toBeGreaterThan(5);
    expect(enDouble(apres.vues)).toEqual([]);
  });

  it("page HACCP : réglages et jours ouverts lus une fois, ceux de chaque restaurant", async () => {
    const lire = async () => {
      const out = [];
      for (const id of ests)
        out.push(
          await getHaccpDaySettings(A.ctx, id),
          await cleaningPlan(A.ctx, id, { now: NOW }),
          await routineStats(A.ctx, id, NOW),
        );
      return out;
    };
    affichage(false);
    const avant = await questions(lire);
    affichage(true);
    const apres = await questions(lire);
    expect(apres.rendu).toEqual(avant.rendu);
    expect(enDouble(apres.vues)).toEqual([]);
  });

  it("chaque appelant reçoit sa propre liste de jours ouverts", async () => {
    affichage(true);
    // Mardi 12 janvier : le premier restaurant est fermé ce jour-là, le deuxième non.
    const jours = await openDaysOf(db, ests, ["2027-01-12"]);
    expect(jours.has(`${ests[0]}|2027-01-12`)).toBe(false);
    expect(jours.has(`${ests[1]}|2027-01-12`)).toBe(true);
    jours.clear();
    expect((await openDaysOf(db, ests, ["2027-01-12"])).has(`${ests[1]}|2027-01-12`)).toBe(true);
  });
});
