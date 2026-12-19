import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import {
  cleanErrorMessage,
  clientMeasuresReport,
  clientPlatform,
  normalizeRoute,
  purgeOldClientMeasures,
  recordClientMeasures,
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
});
