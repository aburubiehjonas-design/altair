import { describe, expect, it } from "vitest";
import type { AccessContext } from "@/lib/auth/permissions";
import { hasPermission } from "@/lib/auth/permissions";
import { TOOLS } from "@/lib/pdf-engine/catalog";
import { sansMesure } from "@/lib/search/numbers";
import { avecOutilsPdf } from "@/lib/search/outils-pdf";
import { searchPages } from "@/lib/search/pages";
import { categoriesFor } from "@/lib/shell/categories";
import { navigationFor } from "@/lib/shell/navigation";

const ctx: AccessContext = { userId: "u", organizationId: "o", role: "owner", establishmentIds: null };
const menu = categoriesFor([], navigationFor(ctx, { hasEmployee: false }).modules);
const pages = (q: string) =>
  searchPages(menu, q, (p) => hasPermission(ctx, p as Parameters<typeof hasPermission>[1]), 30);
const liens = (q: string, m = menu) => (avecOutilsPdf(pages(q), q, m)?.items ?? []).map((i) => i.href);
const outil = (id: string) => `/altair-pdf?outil=${id}`;

describe("les outils d'AltairPDF se trouvent dans la recherche (C08-291)", () => {
  it("chaque outil par son nom suivi de « pdf »", () => {
    const perdus = TOOLS.filter((t) => t.id !== "verifier-facture")
      .map((t) => [t.id, /pdf/i.test(t.label) ? t.label : `${t.label} pdf`] as const)
      .filter(([id, q]) => !liens(q).slice(0, 3).includes(outil(id)));
    expect(perdus).toEqual([]);
  });

  it.each([
    ["caviarder", "caviarder"],
    ["numéroter les pages", "numeroter"],
    ["extraire les images", "extraire-images"],
    ["filigrane", "filigrane"],
    ["factur-x", "verifier-facture"],
    ["réparer un pdf", "reparer"],
    ["fusionner deux pdf", "fusionner"],
    ["signer un pdf", "modifier"],
    ["pdf trop lourd", "compresser"],
    ["word en pdf", "office-vers-pdf"],
    ["convertir un pdf en word", "pdf-vers-word"],
    ["photo en pdf", "images-vers-pdf"],
  ])("« %s » ouvre l'outil en premier", (q, id) => {
    expect(liens(q)[0]).toBe(outil(id));
  });

  it("« réparer un pdf » n'est pas une panne ; les autres recherches ne changent pas", () => {
    expect(liens("réparer un pdf")).not.toContain("/administratif/pannes");
    for (const q of ["-18", "pdf", "planning pdf", "facture pdf", "réparer le four", "comparer", "photo", "signature"])
      expect(liens(q), q).toEqual((pages(q)?.items ?? []).map((i) => i.href));
  });

  it("sans AltairPDF dans le menu, aucun outil n'est proposé", () => {
    const sans = menu.filter((c) => c.code !== "marketing");
    expect(liens("caviarder", sans).filter((h) => h.startsWith("/altair-pdf?"))).toEqual([]);
  });
});

describe("les mots des dernières nouveautés ouvrent leur page (C08-292)", () => {
  it.each([
    ["commentaires sans réponse", "/instagram/commentaires"],
    ["résumé du mois marketing", "/marketing-aujourdhui/rapport"],
    ["habitués perdus de vue", "/clients/analyse"],
    ["récompense fidélité", "/clients/fidelite"],
    ["indemnité de rupture", "/equipe"],
    ["visite mi-carrière", "/rh"],
    ["bfr", "/banque"],
    ["besoin en fonds de roulement", "/banque"],
    ["prêt bancaire", "/finance/comptable"],
    ["chèques vacances", "/ventes/historique"],
    ["tickets resto encaissés", "/ventes/historique"],
    ["ca par an", "/ventes/historique"],
    ["zenchef", "/reservations-google"],
    ["thefork", "/reservations-google"],
    ["scanner un carton", "/haccp/tracabilite"],
    ["lot maison", "/haccp/tracabilite/lot"],
    ["reliquat", "/achats/commandes"],
    ["valeurs nutritionnelles", "/menus"],
    ["congés annoncés", "/rh/absences"],
    ["fermeture annuelle", "/haccp/heures"],
  ])("« %s »", (q, href) => {
    expect(pages(q)?.items[0]?.href).toBe(href);
  });

  it("sans s'inviter dans les recherches voisines", () => {
    const titres = (q: string) => pages(q)?.items.map((i) => i.href) ?? [];
    expect(titres("apprenti")).not.toContain("/finance/charges-fixes");
    expect(titres("bar")).not.toContain("/haccp/tracabilite");
    expect(titres("qui travaille demain")).not.toContain("/rh");
    expect(titres("vacances")[0]).not.toBe("/ventes/historique");
  });

  it("un âge ou une durée n'est pas un numéro de lot (C08-294)", () => {
    expect(sansMesure("visite 45 ans")).toBe("visite");
    expect(sansMesure("évolution sur 3 ans")).toBe("évolution sur");
    expect(sansMesure("lot 45 anchois")).toBe("lot 45 anchois");
  });
});
