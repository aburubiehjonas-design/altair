import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import {
  cleanErrorMessage,
  clientMeasuresReport,
  clientPlatform,
  normalizeRoute,
  purgeOldClientMeasures,
  recordClientMeasures,
  resetClientMeasureLimits,
  PEU_DE_MESURES,
  verdict,
  CLIENT_MEASURE_GLOBAL_HOUR,
} from "@/lib/services/platform/client-measures";
import { resetTestDatabase } from "./helpers";

// Audit performance PERF-15 (v0.643) : mesures des vrais utilisateurs, sans personne identifiée.
beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("mise en forme", () => {
  it("chemin sans identifiants, plateforme d'après l'empreinte, message sans donnée personnelle", () => {
    expect(normalizeRoute("/rh/salaries/3f2a1c4e-1111-4222-8333-944455566677?onglet=x")).toBe("/rh/salaries/:id");
    expect(normalizeRoute("/plateforme/base-de-donnees/audit_log")).toBe("/plateforme/base-de-donnees/:table");
    expect(normalizeRoute("/plateforme/base-de-donnees/cube")).toBe("/plateforme/base-de-donnees/cube");
    expect(normalizeRoute("/achats/commandes/123/bon")).toBe("/achats/commandes/:n/bon");
    expect(normalizeRoute("/ouvrir/abcdefghijklmnopqrstuvwxyz012345")).toBe("/ouvrir/:jeton");
    expect(clientPlatform("Mozilla/5.0 (iPhone) AltairApp/haccp AltairAppVersion/0.592.0")).toEqual({
      platform: "ios",
      appVersion: "0.592.0",
    });
    expect(clientPlatform("Mozilla/5.0 (Linux; Android 14) AltairApp/planning").platform).toBe("android");
    expect(clientPlatform("Mozilla/5.0 (Windows NT 10.0)").platform).toBe("web");
    expect(cleanErrorMessage("Échec pour jean.dupont@mail.fr au 06 12 34 56 78")).toBe(
      "Échec pour <e-mail> au <nombre>",
    );
  });
});

describe("couleur d'une mesure", () => {
  it("ni vert ni orange tant qu'il y a trop peu de mesures (C14-084)", () => {
    expect(verdict({ metric: "LCP", n: PEU_DE_MESURES - 1, p75: 9_000 })).toBe("neutral");
    expect(verdict({ metric: "LCP", n: PEU_DE_MESURES - 1, p75: 100 })).toBe("neutral");
    expect(verdict({ metric: "LCP", n: PEU_DE_MESURES, p75: 2_500 })).toBe("success");
    expect(verdict({ metric: "LCP", n: PEU_DE_MESURES, p75: 2_501 })).toBe("warning");
  });
});

describe("envoi, rapport et purge", () => {
  it("garde les mesures valides, écarte les autres, calcule le P75 et efface après 30 jours", async () => {
    const meta = { userAgent: "Mozilla/5.0", ip: "203.0.113.9" };
    const n = await recordClientMeasures(
      [
        ...[1000, 2000, 3000, 4000].map((value) => ({ metric: "LCP", path: "/planning", value })),
        { metric: "CLS", path: "/planning", value: 0.05 },
        { metric: "LCP", path: "/planning", value: -5 },
        { metric: "INP", path: "/planning", value: null },
        { metric: "autre", path: "/planning", value: 1 },
        { metric: "error", path: "/haccp", message: "TypeError: x is undefined" },
        { metric: "error", path: "/haccp", message: "   " },
      ],
      meta,
    );
    expect(n).toBe(6);
    const r = await clientMeasuresReport(7);
    const lcp = r.vitals.find((v) => v.route === "/planning" && v.metric === "LCP");
    expect(lcp).toMatchObject({ n: 4, platform: "web" });
    expect(lcp!.p75).toBe(3250);
    // Le total annoncé ne compte que des mesures de vitesse, pas les erreurs (C14-047).
    expect(r.totals).toEqual([{ platform: "web", n: 5 }]);
    expect(r.errors[0]).toMatchObject({ message: "TypeError: x is undefined", route: "/haccp", n: 1 });
    expect(await recordClientMeasures("pas une liste", meta)).toBe(0);
    // Limite par adresse : 120 mesures par minute.
    const many = Array.from({ length: 30 }, () => ({ metric: "FCP", path: "/", value: 500 }));
    let kept = 0;
    for (let i = 0; i < 6; i++) kept += await recordClientMeasures(many, { userAgent: null, ip: "198.51.100.7" });
    expect(kept).toBe(120);
    await db.update(schema.clientMeasures).set({ createdAt: new Date(Date.now() - 31 * 86_400_000) });
    expect(await purgeOldClientMeasures()).toBe(126);
  });

  it("un caractère nul ne perd plus tout l'envoi, et la version est celle de la dernière erreur (C14-114, C14-115)", async () => {
    resetClientMeasureLimits();
    const erreur = { metric: "error", path: "/nul\0", message: "bo\0um" };
    const send = (v: string, items: unknown[]) =>
      recordClientMeasures(items, { userAgent: `AltairApp/haccp AltairAppVersion/${v}`, ip: "192.0.2.44" });
    expect(await send("1.9.0", [erreur, { metric: "LCP", path: "/nul", value: 900 }])).toBe(2);
    expect(await send("1.10.0", [erreur])).toBe(1);
    const r = await clientMeasuresReport(7);
    expect(r.errors.find((e) => e.route === "/nul")).toMatchObject({ message: "bo um", n: 2, appVersion: "1.10.0" });
    expect(r.vitals.find((v) => v.route === "/nul")).toMatchObject({ n: 1 });
  });

  it("le code d'une carte de fidélité n'est ni gardé ni affiché, et la page garde une seule ligne (C14-137)", async () => {
    resetClientMeasureLimits();
    await db.delete(schema.clientMeasures);
    await recordClientMeasures(
      ["AB12CD34EF", "GH56JK78LM"].map((c) => ({ metric: "LCP", path: `/carte/${c}`, value: 1000 })),
      { userAgent: null, ip: null },
    );
    const kept = await db.select({ route: schema.clientMeasures.route }).from(schema.clientMeasures);
    expect(kept.map((k) => k.route)).toEqual(["/carte/:jeton", "/carte/:jeton"]);
    // Ligne reçue avant la correction : masquée à la lecture.
    const old = { platform: "web", route: "/carte/NP90QR12ST", metric: "LCP", value: 1000 };
    await db.insert(schema.clientMeasures).values(old);
    await db.insert(schema.clientMeasures).values({ ...old, metric: "error", value: null, message: "Panne" });
    const r = await clientMeasuresReport();
    expect(r.vitals.map((v) => [v.route, v.n])).toEqual([["/carte/:jeton", 3]]);
    expect(r.errors.map((e) => e.route)).toEqual(["/carte/:jeton"]);
  });

  it("plafond global par heure, adresses confondues (audit cyber 20/12, CX-01)", async () => {
    resetClientMeasureLimits();
    const one = [{ metric: "FCP", path: "/", value: 500 }];
    const t0 = new Date("2026-12-20T10:00:00Z");
    // Plafond presque atteint depuis 400 adresses différentes (le compteur global ne dépend pas de la table des adresses).
    let kept = 0;
    const batch = Array.from({ length: 25 }, () => one[0]);
    for (let i = 0; kept < CLIENT_MEASURE_GLOBAL_HOUR - 25; i++)
      kept += await recordClientMeasures(batch, { userAgent: null, ip: `203.0.113.${i % 250}-${i}` }, t0);
    expect(await recordClientMeasures(batch, { userAgent: null, ip: "198.51.100.200" }, t0)).toBe(25);
    expect(await recordClientMeasures(batch, { userAgent: null, ip: "198.51.100.201" }, t0)).toBe(0);
    // Une heure plus tard, le compteur repart.
    const t1 = new Date(t0.getTime() + 3_600_000);
    expect(await recordClientMeasures(one, { userAgent: null, ip: "198.51.100.202" }, t1)).toBe(1);
    resetClientMeasureLimits();
    // Des centaines d'écritures à la suite : plus de 5 s sur une machine de CI chargée (23/12).
  }, 30_000);
});
