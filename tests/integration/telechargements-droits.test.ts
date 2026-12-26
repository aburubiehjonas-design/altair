import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit du 23/12, tour 42 : chaque téléchargement (exports, PDF, registres, photos) est appelé pour de vrai, sans connexion,
 * par un compte sans aucun droit, par un autre restaurant, par un responsable d'un autre établissement et par la direction.
 * Une route ajoutée plus tard est essayée d'office.
 */
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: vi.fn(), delete: vi.fn() }),
  headers: async () => new Headers({ host: "localhost" }),
}));
vi.mock("@/lib/auth/session", async (original) => {
  const lire = async () => (session.ctx ? { ctx: session.ctx, user: { platformAdmin: false }, org: {} } : null);
  return {
    ...(await original<object>()),
    routeSession: lire,
    currentSession: lire,
    // Comme la vraie garde : page de connexion, ou « Accès refusé » quand le droit demandé manque.
    requirePage: async (droit?: Permission) => {
      const s = await lire();
      if (!s || (droit && !hasPermission(s.ctx as AccessContext, droit))) throw new Error("NEXT_REDIRECT");
      return s;
    },
  };
});

type Route = { GET?: (req: NextRequest, a: { params: Promise<Record<string, string>> }) => Promise<Response> };
const fichiers = import.meta.glob<Route>("/src/app/*/**/route.ts");
const routes = Object.keys(fichiers)
  .filter((f) => f.startsWith("/src/app/(app)/") && !f.includes("/oauth/"))
  .sort();
const nom = (f: string) => f.replace("/src/app/(app)", "").replace("/route.ts", "");

/** Un établissement est demandé dans l'adresse (?e=…) : il doit appartenir au compte. */
const PAR_ETABLISSEMENT = [
  "/administratif/affichage/pdf",
  "/administratif/annuaire/urgences",
  "/administratif/objectif/bilan/pdf",
  "/administratif/objectif/pdf",
  "/administratif/objectif/semaine/pdf",
  "/administratif/ventes/affiche",
  "/administratif/ventes/qcm/note",
  "/haccp/dossier/pdf",
  "/haccp/pms/pdf",
  "/planning/export-mois",
  "/planning/pdf",
  "/pointeuse/paie/export",
  "/reputation/lien/carte-pdf",
  "/rh/fin-de-mois/variables",
  "/rh/presence/pdf",
  "/whatsapp/contacts",
];
const GROUPE = [
  "/achats/mercuriales/export",
  "/administration/donnees/export",
  "/administration/journal/export",
  "/clients/export",
  "/equipe/conges/export",
  "/equipe/registre",
  "/fournisseurs/exporter",
  "/haccp/receptions/export",
  "/haccp/temperatures/export",
  "/menus/importer/modele",
  "/stocks/export",
];

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, salarie: string;

async function appel(f: string, ctx: AccessContext | null, id: string = randomUUID()) {
  session.ctx = ctx;
  const { GET } = await fichiers[f]!();
  if (!GET) return null;
  const q = new URLSearchParams({
    e: est,
    establishmentId: est,
    m: "2026-11",
    mois: "2026-11",
    from: "2026-11-01",
    to: "2026-11-30",
    du: "2026-11-01",
    au: "2026-11-30",
    d: "2026-11-10",
    jour: "2026-11-10",
    semaine: "2026-11-09",
    type: "certificat",
  });
  const params = Object.fromEntries(
    [...f.matchAll(/\[(\w+)\]/g)].map((m) => [m[1]!, ["n", "index"].includes(m[1]!) ? "0" : id]),
  );
  try {
    const r = await GET(new NextRequest(`http://localhost${nom(f)}?${q}`), { params: Promise.resolve(params) });
    return {
      status: r.status,
      corps: Buffer.from(await r.arrayBuffer()),
      type: r.headers.get("content-type") ?? "",
      garde: r.headers.get("cache-control") ?? "",
      nom: r.headers.get("content-disposition") ?? "",
    };
  } catch (e) {
    const d = String((e as { digest?: string }).digest ?? (e as Error).message);
    return {
      status: /NEXT_REDIRECT/.test(d) ? 307 : /NOT_FOUND|404/.test(d) ? 404 : 500,
      corps: Buffer.from(d),
      type: "",
      garde: "",
      nom: "",
    };
  }
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Secret");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Zanzibar SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Zanzibar Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe" })).id;
  await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Zanzibar frigo",
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
  });
  salarie = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Zanzibar",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Cuisinière",
        weeklyHours: "39",
        hourlyRateGross: "13",
      },
    })
  ).id;
  const s = (await createSupplier(A.ctx, { name: "Zanzibar Primeurs", email: "z@exemple.fr" })).id;
  await createProduct(A.ctx, { name: "Zanzibar tomate", unit: "kg", category: "food", defaultSupplierId: s });
});
afterAll(async () => {
  await pool.end();
});

/** Modèle vide à remplir : aucune donnée du restaurant. */
const MODELES = ["/ventes/modele"];
const MARQUE = "Zanzibar";
const essaie = async (ctx: AccessContext | null, id?: string) => {
  const out = [];
  for (const f of routes) {
    const r = await appel(f, ctx, id);
    if (r) out.push({ route: nom(f), ...r });
  }
  return out;
};
const ouvertes = (r: { route: string; status: number }[]) => r.filter((x) => x.status === 200).map((x) => x.route);
const pannes = (r: { route: string; status: number; corps: Buffer }[]) =>
  r.filter((x) => x.status >= 500).map((x) => `${x.route} : ${x.corps.toString().slice(0, 120)}`);

describe("Téléchargements : qui peut prendre quoi (audits, tour 42)", () => {
  it("toutes les routes de téléchargement sont essayées", () => {
    expect(routes.length).toBeGreaterThan(75);
  });
  it("sans connexion : rien ne sort", async () => {
    const r = await essaie(null);
    expect(ouvertes(r)).toEqual([]);
    expect(pannes(r)).toEqual([]);
  }, 60_000);
  it("compte sans aucun droit : seulement le modèle de ventes vide, un refus et pas une panne", async () => {
    const r = await essaie({ ...A.ctx, role: "viewer", permissions: new Set() });
    expect(ouvertes(r)).toEqual(MODELES);
    expect(pannes(r)).toEqual([]);
  }, 60_000);
  it("autre restaurant : l'établissement demandé est refusé, aucun nom ne passe", async () => {
    for (const id of [undefined, salarie]) {
      const r = await essaie(B.ctx, id);
      expect(r.filter((x) => x.corps.includes(MARQUE)).map((x) => x.route)).toEqual([]);
      expect(pannes(r)).toEqual([]);
      for (const route of PAR_ETABLISSEMENT)
        expect([route, r.find((x) => x.route === route)?.status]).toEqual([route, 403]);
    }
  }, 60_000);
  it("responsable d'un autre établissement du groupe : ni l'équipe ni les documents de celui-ci", async () => {
    const r = await essaie({ ...A.ctx, role: "manager", establishmentIds: [est2] }, salarie);
    expect(pannes(r)).toEqual([]);
    // Produits et fournisseurs sont communs au groupe ; le personnel ne l'est pas.
    const equipe = r.filter((x) => /^\/(equipe|planning|pointeuse|rh)\//.test(x.route) && x.corps.includes(MARQUE));
    expect(equipe.map((x) => x.route)).toEqual([]);
    for (const route of PAR_ETABLISSEMENT)
      expect([route, r.find((x) => x.route === route)?.status]).toEqual([route, 403]);
  }, 60_000);
  it("direction : les fichiers sortent, remplis ; une adresse abîmée ne provoque pas de panne", async () => {
    const r = await essaie(A.ctx, salarie);
    expect(pannes(r)).toEqual([]);
    const ok = ouvertes(r);
    for (const route of [...PAR_ETABLISSEMENT, ...GROUPE]) expect(ok).toContain(route);
    for (const x of r.filter((x) => x.type === "application/pdf" && x.status === 200))
      expect([x.route, x.corps.subarray(0, 5).toString()]).toEqual([x.route, "%PDF-"]);
    expect(r.find((x) => x.route === "/equipe/registre")?.corps.toString()).toContain(MARQUE);
    expect(pannes(await essaie(A.ctx, "abîmé"))).toEqual([]);
  }, 60_000);
  it("fichier reçu au nom trompeur : l'extension remise dit le vrai type, même pour un fichier déjà gardé (C13-154)", async () => {
    const bytes = Buffer.from("%PDF-1.4\nfictif");
    const id = await uploadEmployeeFile(A.ctx, salarie, { category: "autre", fileName: "arret\u202Efdp.xyz", bytes });
    const r = await appel("/src/app/(app)/fichiers/[id]/route.ts", A.ctx, id);
    expect([r?.status, r?.type, r?.nom]).toEqual([200, "application/pdf", "inline; filename*=UTF-8''arretfdp.xyz.pdf"]);
  });
  it("données du personnel : jamais gardées par le navigateur, visages et signatures compris (C13-054)", async () => {
    const [p] = await db
      .insert(schema.clockEvents)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        employeeId: salarie,
        kind: "in",
        source: "borne",
        createdBy: A.ctx.userId,
        day: "2026-11-10",
        at: new Date("2026-11-10T09:00:00Z"),
      })
      .returning({ id: schema.clockEvents.id });
    const image = { eventId: p!.id, organizationId: A.ctx.organizationId, establishmentId: est, mime: "image/png" };
    await db.insert(schema.clockEventPhotos).values({ ...image, data: Buffer.from("visage") });
    await db.insert(schema.clockEventSignatures).values({ ...image, data: Buffer.from("trait") });
    const r = [...(await essaie(A.ctx, salarie)), ...(await essaie(A.ctx, p!.id))].filter(
      (x) =>
        x.status === 200 &&
        /^\/(equipe|planning|pointeuse|rh)\//.test(x.route) &&
        x.route !== "/equipe/importer/modele",
    );
    const vues = new Set(r.map((x) => x.route));
    expect(vues).toContain("/pointeuse/photo/[id]");
    expect(vues).toContain("/pointeuse/signature/[id]");
    expect(r.filter((x) => !x.garde.includes("no-store")).map((x) => x.route)).toEqual([]);
  }, 60_000);
});
