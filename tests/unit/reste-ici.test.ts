import { readFileSync } from "node:fs";
import { lirePage } from "../lire-page";
import { describe, expect, it, vi } from "vitest";
import { choixDepuisFiche, resteIci, restaurantAffiche } from "@/lib/web/establishment-choice";

const R = "1bdc9e2c-9a2a-405e-aa8a-10178280f295";
const AUTRE = "4d470396-a1c6-4d78-be4b-defc73012c3e";

let demandee = "/finance";
vi.mock("@/lib/auth/session", () => ({ requestPathAndSearch: async () => demandee }));

describe("page ouverte sur un restaurant précis : les liens y restent (C11-099)", () => {
  it("ajoute le restaurant, garde les filtres et l'ancre", () => {
    expect(resteIci("/pointeuse/semaine", R)).toBe(`/pointeuse/semaine?e=${R}`);
    expect(resteIci("/pointeuse?d=2026-12-26", R)).toBe(`/pointeuse?d=2026-12-26&e=${R}`);
    expect(resteIci("/haccp/pms#reglages", R)).toBe(`/haccp/pms?e=${R}#reglages`);
  });
  it("ne touche ni un lien qui dit déjà son restaurant, ni une page sans restaurant ou « Tous », ni un lien extérieur", () => {
    expect(resteIci(`/rh?e=${AUTRE}`, R)).toBe(`/rh?e=${AUTRE}`);
    for (const e of [null, "", "all", "n'importe quoi"]) expect(resteIci("/rh", e)).toBe("/rh");
    expect(resteIci("https://exemple.fr/", R)).toBe("https://exemple.fr/");
    expect(resteIci("#contrat", R)).toBe("#contrat");
  });
  it("onglets, sous-pages et fil d'Ariane passent par là", () => {
    for (const f of ["sub-nav", "sub-pages", "breadcrumbs"]) {
      const s = readFileSync(`src/components/shell/${f}.tsx`, "utf8");
      expect(s).toContain("<LienIci");
      expect(s).not.toMatch(/<Link\b/);
    }
  });
  it("une redirection garde le restaurant de la page demandée (Finance, pages réservées des stocks)", async () => {
    const { suiteIci } = await import("@/lib/web/suite-ici");
    expect(await suiteIci("/finance/mon-argent")).toBe("/finance/mon-argent");
    demandee = `/stocks?e=${R}&q=riz`;
    expect(await suiteIci("/stocks/inventaires?reservee=1")).toBe(`/stocks/inventaires?reservee=1&e=${R}`);
  });
  it("« Relier Pennylane » et « WhatsApp » ouvrent le restaurant de la page, jamais le premier de la liste", () => {
    for (const f of [
      "src/app/(app)/finance/charges-fixes/page.tsx",
      "src/app/(app)/finance/comptable/page.tsx",
      "src/app/(app)/finance/factures/page.tsx",
      "src/app/(app)/finance/factures/deposer/page.tsx",
      "src/app/(app)/finance/factures/clients/nouvelle/page.tsx",
      "src/components/finance/first-figures.tsx",
      "src/components/finance/never-read.tsx",
      "src/app/(app)/reservations-google/page.tsx",
    ])
      expect(lirePage(f), f).not.toMatch(/<(Link|a)\b[^>]*href="\/(banque\/pennylane|whatsapp)"/);
  });
});

describe("fiche d'un restaurant (panne, commande, bulletin) : le retour et les onglets restent chez lui (C11-101)", () => {
  it("le lien porte « ici », jamais en plus d'un choix déjà dans l'adresse", () => {
    expect(resteIci("/administratif/pannes", R, "ici")).toBe(`/administratif/pannes?ici=${R}`);
    expect(resteIci(`/rh?e=${AUTRE}`, R, "ici")).toBe(`/rh?e=${AUTRE}`);
    expect(resteIci(`/rh?ici=${AUTRE}`, R, "ici")).toBe(`/rh?ici=${AUTRE}`);
  });
  it("remplace un autre restaurant retenu, garde « Tous », sert de repli aux pages d'un seul restaurant", () => {
    const acces = [AUTRE, R];
    expect(choixDepuisFiche(R, AUTRE, acces)).toEqual({ choix: R, defaut: R });
    expect(choixDepuisFiche(R, "all", acces)).toEqual({ choix: "all", defaut: R });
    expect(choixDepuisFiche(R, null, acces)).toEqual({ choix: null, defaut: R });
  });
  it("un restaurant hors de portée du compte est ignoré", () => {
    expect(choixDepuisFiche(R, AUTRE, [AUTRE])).toEqual({ choix: AUTRE, defaut: null });
    expect(choixDepuisFiche([R], null, [R])).toEqual({ choix: null, defaut: null });
  });
  it("l'en-tête dit le même restaurant que la page", () => {
    const p = ["e:all", `e:${AUTRE}`, `e:${R}`];
    expect(restaurantAffiche(null, `e:${AUTRE}`, p, R)).toBe(`e:${R}`);
    expect(restaurantAffiche(null, "e:all", p, R)).toBe("e:all");
    expect(restaurantAffiche(AUTRE, `e:${AUTRE}`, p, R)).toBe(`e:${AUTRE}`);
  });
  it("les fiches qui ont un seul restaurant le disent", () => {
    for (const f of [
      "achats/avoirs",
      "achats/commandes",
      "administratif/pannes",
      "administratif/postes",
      "banque/mouvements",
      "finance/factures",
      "haccp/receptions",
      "maintenance/pannes",
      "rh/bulletins",
      "stocks/inventaires",
    ])
      expect(readFileSync(`src/app/(app)/${f}/[id]/page.tsx`, "utf8"), f).toContain("<RestaurantFiche id=");
  });
});
