import { describe, expect, it } from "vitest";
import { POSTINGS, POSTING_DISCLAIMER, TO_COMPLETE, postingState, renderPostingBody } from "@/lib/compliance/postings";

describe("affichages : règles (v0.94)", () => {
  it("catalogue cohérent : codes uniques, chaque {champ} du corps est déclaré", () => {
    expect(new Set(POSTINGS.map((p) => p.code)).size).toBe(POSTINGS.length);
    for (const p of POSTINGS) {
      const keys = new Set(p.fields.map((f) => f.key));
      for (const line of p.body) for (const m of line.matchAll(/\{(\w+)\}/g)) expect(keys.has(m[1]!), `${p.code}.${m[1]}`).toBe(true);
    }
  });
  it("aucun texte de loi, montant, délai ni mot « obligatoire » inventé", () => {
    const all = JSON.stringify(POSTINGS).toLowerCase();
    expect(all).not.toMatch(/article [lrd]?\d|amende|€|obligatoire|\d+ jours?/);
    expect(POSTING_DISCLAIMER).toMatch(/à valider par un professionnel/);
  });
  it("champ vide → « À compléter » ; états", () => {
    const m = POSTINGS.find((p) => p.code === "mediation")!;
    expect(renderPostingBody(m, { mediateur: "X" })).toEqual(["Médiateur : X", `Coordonnées : ${TO_COMPLETE}`]);
    expect(postingState(m, null)).toBe("a_preparer");
    expect(postingState(m, { values: { mediateur: "X" }, hasPhoto: false, validatedAt: null })).toBe("a_completer");
    expect(postingState(m, { values: { mediateur: "X", coordonnees: "Y" }, hasPhoto: false, validatedAt: null })).toBe("prete");
    expect(postingState(m, { values: {}, hasPhoto: true, validatedAt: null })).toBe("installee");
    expect(postingState(m, { values: {}, hasPhoto: true, validatedAt: new Date() })).toBe("validee");
  });
});

describe("justificatif proposé (v0.96)", async () => {
  const { suggestProof, keywords, categoriesForDomain } = await import("@/lib/compliance/proof-suggest");
  const docs = [
    { id: "1", title: "Vérification extincteurs 2026", category: "controle", dueState: "ok" },
    { id: "2", title: "Contrat de collecte des biodéchets", category: "contrat", dueState: "ok" },
    { id: "3", title: "Registre de sécurité (ancien)", category: "controle", dueState: "expired" },
    { id: "4", title: "Registre de sécurité ERP", category: "controle", dueState: "soon" },
  ];
  it("rapproche par mots communs, ignore les documents échus et les mots trop généraux", () => {
    expect(keywords("Vérifications périodiques (extincteurs)")).toEqual(new Set(["verification", "extincteur"]));
    expect(suggestProof({ code: "SEC-VERIFICATIONS", title: "Vérifications périodiques (extincteurs, électricité, gaz, alarmes)", domain: "securite" }, docs)?.id).toBe("1");
    expect(suggestProof({ code: "SEC-REGISTRE-ERP", title: "Registre de sécurité ERP", domain: "securite" }, docs)?.id).toBe("4");
    expect(suggestProof({ code: "ENV-BIODECHETS", title: "Tri et collecte des biodéchets et huiles usagées", domain: "environnement" }, docs)?.id).toBe("2");
    expect(suggestProof({ code: "FIS-CFE", title: "Cotisation foncière des entreprises (CFE)", domain: "fiscal" }, docs)).toBeNull();
    expect(categoriesForDomain("securite").has("controle")).toBe(true);
  });
});

describe("carte vers affiches (v0.96)", async () => {
  const { menuAllergensText, menuPricesText } = await import("@/lib/compliance/postings");
  it("rien d'inventé sans fiche vendue ; prix groupés par rubrique ; allergènes non renseignés signalés à vérifier", () => {
    expect(menuPricesText([], String)).toBeNull();
    expect(menuAllergensText([], String)).toBeNull();
    const menu = [{ name: "Soupe", courseLabel: "Entrée", priceTtc: "7", allergens: { contains: [], traces: [] } }];
    expect(menuPricesText(menu, (p) => `${p} €`)).toBe("Entrée\nSoupe : 7 €");
    expect(menuAllergensText(menu, String)).toMatch(/Soupe : allergènes à vérifier/);
  });
});
