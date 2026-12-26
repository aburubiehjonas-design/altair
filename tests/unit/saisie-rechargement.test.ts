import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MESSAGE_COUPURE, MESSAGE_MUET, estCoupureReseau, sansCoupure } from "@/lib/web/coupure-reseau";
import { gardeSiCachee, sansDatesDeLaVeille, type Saisie } from "@/lib/web/saisie-gardee";

const lire = (p: string) => readFileSync(p, "utf8");
const muet = () => new Error("An unexpected response was received from the server.");
const vide = { status: "idle", message: null as string | null };

/** Appli HACCP, tour 13 : la page se recharge ou ALTAIR redémarre pendant une saisie. */
describe("serveur qui redémarre pendant un envoi", () => {
  it("la saisie reste, avec un message qui n'accuse pas le Wi-Fi", async () => {
    const r = await sansCoupure(async (): Promise<typeof vide> => Promise.reject(muet()))(vide, new FormData());
    expect(r).toEqual({ status: "error", message: MESSAGE_MUET });
    const reseau = await sansCoupure(async (): Promise<typeof vide> =>
      Promise.reject(new TypeError("Failed to fetch")),
    )(vide, new FormData());
    expect(reseau.message).toBe(MESSAGE_COUPURE);
  });
  it("une vraie erreur d'ALTAIR n'est jamais prise pour un redémarrage", async () => {
    expect(estCoupureReseau(Object.assign(muet(), { digest: "123" }))).toBe(false);
    expect(estCoupureReseau(new Error("Autre chose"))).toBe(false);
    await expect(
      sansCoupure(async (): Promise<typeof vide> => Promise.reject(new Error("Autre chose")))(vide, new FormData()),
    ).rejects.toThrow();
  });
  it("même saisie renvoyée après un redémarrage : même clé d'envoi, donc jamais deux enregistrements", async () => {
    const cles: unknown[] = [];
    const envoi = sansCoupure(
      async (_s: typeof vide, f: FormData): Promise<typeof vide> => {
        cles.push(f.get("_envoi"));
        throw muet();
      },
      { uneFois: true },
    );
    for (let i = 0; i < 2; i++) {
      const f = new FormData();
      f.set("produit", "Blanquette");
      await envoi(vide, f);
    }
    expect(cles[0]).toBeTruthy();
    expect(cles[1]).toBe(cles[0]);
  });
});

describe("page rechargée pendant une saisie", () => {
  const s = (tapeLe: string): Saisie => ({
    path: "/haccp/nuisibles",
    owner: "x",
    at: Date.parse("2026-12-24T07:00:00Z"),
    tapeLe: Date.parse(tapeLe),
    ids: "",
    bouton: "Enregistrer",
    champs: [
      { name: "visitOn", type: "date", value: "2026-12-23" },
      { name: "technicianName", type: "text", value: "Paul" },
    ],
  });
  const now = Date.parse("2026-12-24T07:00:05Z");
  it("commencée la veille : le texte revient, pas la date d'hier", () => {
    const r = sansDatesDeLaVeille(s("2026-12-23T22:30:00Z"), now);
    expect(r.champs.map((c) => !!c.perime)).toEqual([true, false]);
  });
  it("commencée après minuit à Paris : la date choisie est gardée", () => {
    const x = s("2026-12-23T23:30:00Z");
    expect(sansDatesDeLaVeille(x, now)).toBe(x);
  });
  it("les rechargements d'ALTAIR gardent d'abord la saisie", () => {
    for (const f of [
      "src/lib/web/nouvelle-version.ts",
      "src/components/shell/day-watch.tsx",
      "src/components/shell/pull-to-refresh.tsx",
    ])
      expect(lire(f), f).toContain("rechargerEnGardant");
  });
  it("les écrans qui ont leur propre brouillon ne sont pas remis deux fois", () => {
    for (const f of ["round-form.tsx", "checklists/fill-form.tsx", "receptions/reception-form.tsx"])
      expect(lire(`src/app/(app)/haccp/${f}`), f).toContain("data-brouillon");
  });

  it("appli Commande : saisie gardée si le téléphone ferme la page, sauf les écrans qui ont leur brouillon", () => {
    for (const p of ["/achats/panier", "/fournisseurs/nouveau", "/stocks", "/menus/fiches"])
      expect(gardeSiCachee(p), p).toBe(true);
    for (const f of [
      "achats/commandes/order-editor.tsx",
      "achats/commandes/reception-form.tsx",
      "achats/factures/nouvelle/invoice-form.tsx",
      "menus/recipe-form.tsx",
      "stocks/inventaires/[id]/count-form.tsx",
    ])
      expect(lire(`src/app/(app)/${f}`), f).toContain("data-brouillon");
  });
});
