import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as dossier } from "@/app/controle/dossier/route";
import { POST as haccp } from "@/app/controle/haccp/route";
import { POST as pieces } from "@/app/controle/pieces/route";
import { POST as pms } from "@/app/controle/pms/route";
import { POST as rh } from "@/app/controle/rh/route";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import { createAdminShare } from "@/lib/services/administratif/administratif-share";
import { createInspectionShare } from "@/lib/services/compliance/compliance-share";
import { createHaccpShare } from "@/lib/services/haccp/haccp-inspector-share";
import { createRhShare } from "@/lib/services/team/rh-inspection";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360°, chantier 13, tour 51 : les cinq portes publiques du contrôleur, jouées par de vraies requêtes. Chaque lien n'ouvre
 * que sa porte ; coupé, expiré ou d'un compte suspendu, il n'ouvre rien ; dix essais ratés ferment la porte. Données fictives.
 */
const PORTES = { dossier, haccp, pms, rh, pieces } as const;
type Porte = keyof typeof PORTES;
const S = schema.inspectionShares;
let A: Awaited<ReturnType<typeof makeTenant>>;
const liens: Record<"compliance" | "haccp" | "rh" | "admin", string> = { compliance: "", haccp: "", rh: "", admin: "" };
const OUVRE: Record<keyof typeof liens, Porte[]> = {
  compliance: ["dossier"],
  haccp: ["haccp", "pms"],
  rh: ["rh"],
  admin: ["pieces"],
};
let n = 0;
const demande = async (
  porte: Porte,
  token: string,
  plus: Record<string, string> = {},
  ip = `198.51.100.${(n++ % 250) + 1}`,
) => {
  const r = await PORTES[porte](
    new Request(`https://altair.test/controle/${porte}`, {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: new URLSearchParams({ token, ...plus }),
    }),
  );
  const corps = Buffer.from(await r.arrayBuffer());
  return { statut: r.status, type: r.headers.get("content-type") ?? "", cache: r.headers.get("cache-control"), corps };
};
const partout = async (attendu: number) => {
  for (const [sorte, token] of Object.entries(liens))
    for (const porte of OUVRE[sorte as keyof typeof liens])
      expect((await demande(porte, token)).statut, `${sorte} ${porte}`).toBe(attendu);
};

beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await resetTestDatabase();
  A = await makeTenant("Contrôle");
  const co = await createCompany(A.ctx, { legalName: "Contrôle SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test" })).id;
  const doc = await PDFDocument.create();
  doc.addPage();
  await depositPiece(A.ctx, { establishmentId: est, piece: "bail" }, { fileName: "bail.pdf", bytes: await doc.save() });
  const T = todayParis();
  const base = { establishmentId: est, hours: 4, authorName: "Direction fictive" };
  liens.compliance = (await createInspectionShare(A.ctx, { ...base, inspector: "commission_securite" })).token;
  liens.haccp = (await createHaccpShare(A.ctx, { ...base, from: T, to: T }, T)).token;
  liens.rh = (
    await createRhShare(A.ctx, { ...base, inspector: "urssaf", from: T.slice(0, 7), to: T.slice(0, 7) })
  ).token;
  liens.admin = (
    await createAdminShare(A.ctx, {
      ...base,
      control: "libre",
      pieces: ["bail"],
      period: { from: T.slice(0, 7), to: T.slice(0, 7) },
      consent: false,
      origin: "https://altair.test",
    })
  ).token;
});
afterAll(async () => {
  await pool.end();
});

describe("portes du contrôleur", () => {
  it("chaque lien ouvre sa porte et aucune autre", async () => {
    for (const [sorte, token] of Object.entries(liens))
      for (const porte of Object.keys(PORTES) as Porte[]) {
        const r = await demande(porte, token);
        const oui = OUVRE[sorte as keyof typeof liens].includes(porte);
        expect(r.statut, `${sorte} → ${porte} : ${r.corps.subarray(0, 120)}`).toBe(oui ? 200 : 410);
        expect(r.cache, porte).toContain("no-store");
        if (oui) {
          expect(r.type).toMatch(/application\/(zip|pdf)/);
          expect(r.corps.length).toBeGreaterThan(100);
        } else expect(r.corps.toString()).not.toMatch(/Bistrot|fictive/i);
      }
  });

  it("jeton abîmé, vide ou très long : même refus, sans erreur du serveur", async () => {
    for (const porte of Object.keys(PORTES) as Porte[])
      for (const t of [
        "",
        liens.rh.slice(0, -1),
        `${liens.rh}A`,
        liens.rh.toLowerCase(),
        "\u0000",
        "é".repeat(43),
        "a".repeat(50_000),
      ])
        expect((await demande(porte, t)).statut, `${porte} ${t.slice(0, 10)}`).toBe(410);
  });

  it("pièce hors du lien ou chemin inventé : rien n'est donné", async () => {
    for (const piece of ["paie", "statuts", "../../etc/passwd", "__proto__", "constructor", crypto.randomUUID()]) {
      const r = await demande("pieces", liens.admin, { piece });
      expect([404, 410, 422], piece).toContain(r.statut);
      expect(r.type).toContain("text/plain");
    }
  });

  it("dix essais ratés : l'adresse est arrêtée, même avec un bon lien", async () => {
    for (let i = 0; i < 10; i++) await demande("rh", "x".repeat(43), {}, "192.0.2.77");
    for (const [sorte, token] of Object.entries(liens))
      expect((await demande(OUVRE[sorte as keyof typeof liens][0]!, token, {}, "192.0.2.77")).statut).toBe(429);
  });

  it("compte suspendu, lien expiré, lien coupé : plus rien ne s'ouvre", async () => {
    const O = schema.organizations;
    await db.update(O).set({ suspendedAt: new Date() }).where(eq(O.id, A.org.id));
    await partout(410);
    await db.update(O).set({ suspendedAt: null }).where(eq(O.id, A.org.id));
    await partout(200);
    const lignes = await db.select().from(S);
    await db.update(S).set({ createdAt: new Date(Date.now() - 7_200_000), expiresAt: new Date(Date.now() - 1000) });
    await partout(410);
    for (const l of lignes)
      await db.update(S).set({ expiresAt: l.expiresAt, revokedAt: new Date() }).where(eq(S.id, l.id));
    await partout(410);
  });
});
