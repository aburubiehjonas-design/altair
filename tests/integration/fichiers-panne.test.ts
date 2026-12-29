import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { db, pool, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveCorporateTaxSettings } from "@/lib/services/finance/profit";
import { prefillWeeklyRest } from "@/lib/services/team/planning-absences";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * C12-089 : base injoignable quelques secondes (redémarrage, saturation). Un fichier ou un lien ne doit jamais être annoncé
 * « introuvable » : la personne croyait sa preuve HACCP perdue, ou redemandait un document à signer. Une route ajoutée plus
 * tard est essayée d'office.
 */
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: vi.fn(), delete: vi.fn() }),
  headers: async () => new Headers({ host: "localhost" }),
}));
vi.mock("@/lib/auth/session", async (original) => {
  const lire = async () =>
    session.ctx
      ? {
          ctx: session.ctx,
          user: { platformAdmin: true, id: "00000000-0000-4000-8000-000000000001" },
          org: { modulePacks: null },
        }
      : null;
  return {
    ...(await original<object>()),
    routeSession: lire,
    currentSession: lire,
    requirePage: async (droit?: Permission) => {
      const s = await lire();
      if (!s || (droit && !hasPermission(s.ctx as AccessContext, droit))) throw new Error("NEXT_REDIRECT");
      return s;
    },
  };
});

type Route = { GET?: (req: NextRequest, a: { params: Promise<Record<string, string>> }) => Promise<Response> };
const fichiers = import.meta.glob<Route>("/src/app/*/**/route.ts");
// Sans lecture en base : la photo d'un mot (« tomate ») a l'illustration livrée pour repli, le résultat d'AltairPDF est gardé
// 30 minutes sur le serveur, l'export Pennylane renvoie vers sa page de suivi.
const routes = Object.keys(fichiers)
  .filter(
    (f) =>
      f.startsWith("/src/app/(app)/") &&
      !["/oauth/", "/produits/photo/[mot]", "/altair-pdf/resultat/", "/exports/telecharger/"].some((x) =>
        f.includes(x),
      ),
  )
  .sort();

let A: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Panne");
});
afterAll(async () => {
  await pool.end();
});

/** Valeurs admises des paramètres qui ne sont pas des identifiants. */
const VALEURS: Record<string, string> = { index: "0", n: "0", what: "devis" };

/** Le geste, pendant que la base ne répond plus. */
async function sansBase<T>(geste: () => Promise<T>): Promise<T> {
  const vrai = (globalThis as unknown as { altairPool: { connect: unknown; query: unknown } }).altairPool;
  const coupee = () => Promise.reject(new Error("connexion à la base coupée (simulée)"));
  const espions = (["connect", "query"] as const).map((m) =>
    vi.spyOn(vrai as { connect(): unknown; query(): unknown }, m),
  );
  for (const e of espions) (e as { mockImplementation(f: unknown): unknown }).mockImplementation(coupee);
  const muet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    return await geste();
  } finally {
    for (const e of [...espions, muet]) e.mockRestore();
  }
}

describe("base coupée quelques secondes", () => {
  it("aucun fichier n'est annoncé introuvable", async () => {
    expect(routes.length).toBeGreaterThan(80);
    session.ctx = A.ctx;
    const faux: string[] = [];
    for (const f of routes) {
      const { GET } = await fichiers[f]!();
      if (!GET) continue;
      const params: Record<string, string> = {};
      for (const [, p] of f.matchAll(/\[(?:\.\.\.)?(\w+)\]/g)) params[p!] = VALEURS[p!] ?? randomUUID();
      const adresse = new URL("http://localhost/x?type=contrat&date=2026-12-01&mois=2026-12&month=2026-12&year=2026");
      for (const c of ["scan", "e", "id", "ids", "establishmentId", "etablissement", "est", "v", "version"])
        adresse.searchParams.set(c, randomUUID());
      const req = new NextRequest(adresse);
      // Une erreur qui remonte devient une réponse 500 de Next.js : la page dit que c'est une panne.
      const r = await sansBase(() => GET(req, { params: Promise.resolve(params) }).catch(() => null));
      // Sans numéro dans son adresse, une route peut refuser une demande incomplète (400) ou renvoyer vers sa page.
      if (r && (f.includes("/[") ? r.status < 500 : r.status === 404)) faux.push(`${r.status} ${f}`);
    }
    expect(faux).toEqual([]);
  });

  it("un lien à signer ou une demande de prix propose de réessayer, il n'est pas dit périmé", async () => {
    session.ctx = null;
    const { signatureInfoAction } = await import("@/app/signer/actions");
    const { priceRequestInfoAction } = await import("@/app/demande-de-prix/actions");
    const jeton = "a".repeat(43);
    await expect(sansBase(() => signatureInfoAction({ token: jeton }))).rejects.toThrow();
    await expect(sansBase(() => priceRequestInfoAction(jeton))).rejects.toThrow();
    // Base revenue : un lien inconnu reste un lien refusé.
    expect(await signatureInfoAction({ token: jeton })).toBeNull();
    expect(await priceRequestInfoAction(jeton)).toBeNull();
  });

  it("une panne au milieu n'est jamais prise pour « hors de votre périmètre » ou « mois clos »", async () => {
    const societe = await createCompany(A.ctx, { legalName: "Panne SAS" });
    const e = await createEstablishment(A.ctx, { companyId: societe.id, name: "Panne" });
    const limite = { ...A.ctx, establishmentIds: [e.id] };
    const lectures = {
      repos: (dbx: DB) => prefillWeeklyRest(limite, e.id, "2026-12-28", { today: "2026-12-25" }, dbx),
      impot: (dbx: DB) =>
        saveCorporateTaxSettings(
          limite,
          {
            companyId: societe.id,
            reducedRateEligible: true,
            reducedRatePct: "15",
            reducedThreshold: "42500",
            normalRatePct: "25",
          },
          dbx,
        ),
    };
    for (const [nom, geste] of Object.entries(lectures)) {
      // Combien de lectures le geste fait, puis une coupure à chacune d'elles.
      let total = 0;
      const compteur = (coupure: number) => {
        let n = 0;
        return new Proxy(db, {
          get(cible, cle) {
            const v = Reflect.get(cible, cle) as unknown;
            if (cle !== "select") return typeof v === "function" ? v.bind(cible) : v;
            return (...a: unknown[]) => {
              total = Math.max(total, ++n);
              if (n === coupure) throw new Error("coupure simulée");
              return (v as (...x: unknown[]) => unknown).apply(cible, a);
            };
          },
        }) as DB;
      };
      await geste(compteur(0));
      expect(total, nom).toBeGreaterThan(1);
      const lus = total;
      for (let i = 1; i <= lus; i++)
        await expect(geste(compteur(i)), `${nom}, lecture ${i}`).rejects.toThrow("coupure simulée");
    }
  });
});
