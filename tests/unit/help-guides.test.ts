import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { termForFigure } from "@/lib/help/figure-terms";
import {
  GLOSSARY,
  HELP_AREAS,
  HELP_GUIDES,
  SALARIE_GUIDES,
  cleanPath,
  guideBySlug,
  guidesFor,
  guidesForPage,
  helpGroup,
  pageMatches,
  quotedLabels,
  searchHelp,
  termsForPage,
} from "@/lib/help";

/** Tous les fichiers de l'interface, sauf l'aide elle-même (sinon un libellé inventé se validerait tout seul). */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return p.endsWith("lib/help") || p.endsWith("(app)/aide") ? [] : files(p);
    return /\.tsx?$/.test(f) ? [p] : [];
  });
}
const plain = (s: string) =>
  s
    .replace(/&apos;|&#39;|’/g, "'")
    .replace(/&nbsp;|\u00a0|\u202f/g, " ")
    .replace(/&laquo;|&raquo;/g, "")
    .replace(/\{" "\}/g, " ")
    .replace(/\s+/g, " ");
const source = plain(
  files("src")
    .map((f) => readFileSync(f, "utf8"))
    .join("\n"),
);

const pageFile = (href: string) =>
  ["src/app/(app)", "src/app"].map((r) => join(r, href === "/" ? "" : href, "page.tsx")).find(existsSync) ?? null;

/** Exemples de recherche et mots d'un document, pas des boutons. */
const NOT_LABELS = new Set(["frigo", "commande"]);

describe("aide : contenu exact", () => {
  it("chaque guide a un identifiant unique, une zone connue et des étapes courtes", () => {
    expect(new Set(HELP_GUIDES.map((g) => g.slug)).size).toBe(HELP_GUIDES.length);
    for (const g of HELP_GUIDES) {
      expect(g.slug).toMatch(/^[a-z0-9-]+$/);
      expect(HELP_AREAS.some((a) => a.code === g.area)).toBe(true);
      expect(g.steps.length, g.slug).toBeGreaterThanOrEqual(2);
      expect(g.steps.length, g.slug).toBeLessThanOrEqual(5);
      for (const s of [...g.steps, g.tip ?? ""]) {
        expect(s.length, s).toBeLessThanOrEqual(190);
        expect(s, s).not.toMatch(/—/);
      }
      expect(g.words.length, g.slug).toBeGreaterThanOrEqual(3);
    }
  });

  it("chaque libellé entre « » existe dans l'interface", () => {
    const missing = HELP_GUIDES.flatMap((g) =>
      [...g.steps, g.tip ?? ""]
        .flatMap(quotedLabels)
        .filter((l) => !NOT_LABELS.has(l) && !source.includes(plain(l)))
        .map((l) => `${g.slug} : « ${l} »`),
    );
    expect(missing).toEqual([]);
  });

  it("chaque guide mène à une vraie page et demande le droit de cette page", () => {
    for (const g of HELP_GUIDES) {
      const f = pageFile(g.href);
      expect(f, `${g.slug} → ${g.href}`).not.toBeNull();
      const need = readFileSync(f!, "utf8").match(/requirePage\(\s*"([a-z]+\.[a-z]+)"/)?.[1];
      if (need) expect(g.needs as readonly string[], `${g.slug} : droit de ${g.href}`).toContain(need);
    }
  });

  it("chaque page citée par un guide ou le lexique existe", () => {
    const pages = [...HELP_GUIDES.flatMap((g) => g.pages ?? []), ...GLOSSARY.flatMap((t) => t.pages ?? [])];
    const missing = [...new Set(pages)].filter((p) =>
      p.endsWith("/*") ? !existsSync(join("src/app/(app)", p.slice(0, -2))) : !pageFile(p),
    );
    expect(missing).toEqual([]);
  });

  it("le lexique : identifiants uniques, phrases courtes", () => {
    expect(new Set(GLOSSARY.map((t) => t.slug)).size).toBe(GLOSSARY.length);
    for (const t of GLOSSARY) {
      expect(t.text.length, t.term).toBeLessThanOrEqual(230);
      expect(t.text, t.term).not.toMatch(/—/);
    }
  });
});

describe("aide : ce que voit chaque compte", () => {
  const open = () => true;
  it("sans aucun droit : seulement les guides ouverts à tous", () => {
    const g = guidesFor({ can: () => false, open });
    expect(g.length).toBeGreaterThan(2);
    expect(g.every((x) => x.needs.length === 0)).toBe(true);
  });
  it("il faut tous les droits du geste, pas seulement celui de la page", () => {
    const viewer = guidesFor({ can: (p) => p === "team.view", open }).map((g) => g.slug);
    expect(viewer).not.toContain("faire-le-planning");
  });
  it("une page fermée par l'abonnement retire ses guides", () => {
    const g = guidesFor({ can: () => true, open: (p) => !p.startsWith("/finance") });
    expect(g.some((x) => x.href.startsWith("/finance"))).toBe(false);
    expect(g.some((x) => x.href.startsWith("/haccp"))).toBe(true);
  });
  it("un salarié a ses propres guides", () => {
    expect(SALARIE_GUIDES.every((g) => g.href.startsWith("/mon-planning"))).toBe(true);
    expect(guidesFor({ can: (p) => p === "self.view", open }, SALARIE_GUIDES)).toHaveLength(SALARIE_GUIDES.length);
  });
});

describe("aide : sur la page ouverte", () => {
  const slugs = (p: string) => guidesForPage(p, HELP_GUIDES).map((g) => g.slug);
  it("les gestes de la page d'abord", () => {
    expect(slugs("/haccp/releves")[0]).toBe("relever-les-temperatures");
    expect(slugs("/planning?semaine=2026-12-21").slice(0, 2)).toEqual(["faire-le-planning", "publier-le-planning"]);
  });
  it("une page de détail reprend la page au-dessus", () => {
    expect(slugs("/achats/avoirs/0b6e")).toContain("demander-un-avoir");
    expect(slugs("/stocks/pertes/12/photo")).toContain("declarer-une-perte");
  });
  it("l'accueil propose les premiers pas, une page inconnue rien", () => {
    expect(slugs("/")[0]).toBe("bien-demarrer");
    expect(slugs("/page-inconnue")).toEqual([]);
  });
  it("les mots de la page", () => {
    expect(termsForPage("/finance/previsions").map((t) => t.slug)).toContain("seuil-de-rentabilite");
    expect(termsForPage("/page-inconnue")).toEqual([]);
  });
  it("motifs et chemins", () => {
    expect(pageMatches("/menus/*", "/menus")).toBe(false);
    expect(pageMatches("/menus/*", "/menus/12")).toBe(true);
    expect(cleanPath("/haccp/?e=1#x")).toBe("/haccp");
    expect(cleanPath("/")).toBe("/");
    expect(guideBySlug("faire-un-inventaire")?.href).toBe("/stocks/inventaires");
    expect(guideBySlug("inconnu")).toBeNull();
  });
});

describe("aide : recherche comme on parle", () => {
  const manager = guidesFor({ can: () => true, open: () => true });
  const first = (q: string) => searchHelp(q, manager).guides[0]?.slug;
  it.each([
    ["comment ajouter un frigo ?", "ajouter-un-frigo"],
    ["je veux faire le planing", "faire-le-planning"],
    ["mot de passe oublié", "changer-son-mot-de-passe"],
    ["commander chez un fournisseur", "passer-une-commande"],
    ["etiquette dlc", "imprimer-une-etiquette-dlc"],
    ["le controleur arrive", "preparer-un-controle-dhygiene"],
    ["fiche de paie", "distribuer-les-bulletins"],
    ["ca ne marche pas", "demander-de-laide"],
    ["loyer", "ajouter-une-charge-fixe"],
    ["inventaire", "faire-un-inventaire"],
    ["embaucher un cuisinier", "ajouter-un-salarie"],
    ["repondre avis google", "repondre-a-un-avis"],
    ["est ce que je gagne de l'argent", "savoir-si-je-gagne-de-largent"],
    ["tablette cuisine", "relier-une-tablette"],
  ])("« %s »", (q, slug) => {
    expect(first(q)).toBe(slug);
  });
  it("la même question d'un salarié mène à son espace", () => {
    expect(searchHelp("fiche de paie", SALARIE_GUIDES).guides[0]?.slug).toBe("trouver-ma-fiche-de-paie");
  });
  it("un mot du lexique", () => {
    expect(searchHelp("c'est quoi l'EBE", HELP_GUIDES).terms[0]?.slug).toBe("ebe");
    expect(searchHelp("point mort", HELP_GUIDES).terms[0]?.slug).toBe("seuil-de-rentabilite");
  });
  it("rien de vide ni d'inventé", () => {
    for (const q of ["", " ", "?", "comment", "xylophone", "<script>", "a".repeat(5000)])
      expect(searchHelp(q, HELP_GUIDES).guides, q.slice(0, 20)).toEqual([]);
  });
});

describe("aide : dans la recherche générale et sous les chiffres", () => {
  it("le groupe « Comment faire » mène aux guides, et disparaît sans réponse", () => {
    const g = helpGroup("frigo", HELP_GUIDES)!;
    expect(g.items.length).toBeLessThanOrEqual(3);
    expect(g.items.map((x) => x.href)).toContain("/aide/ajouter-un-frigo");
    expect(helpGroup("xylophone", HELP_GUIDES)).toBeNull();
  });
  it("un chiffre connu est expliqué, un chiffre voisin ne l'est pas à tort", () => {
    expect(termForFigure("Bénéfice avant impôt")?.slug).toBe("benefice-avant-impot");
    expect(termForFigure("Masse salariale chargée estimée")?.slug).toBe("masse-salariale-chargee");
    expect(termForFigure("Productivité (CA HT / heure)")?.slug).toBe("productivite");
    expect(termForFigure("Résultat courant avant impôt")).toBeNull();
    expect(termForFigure("Nombre de tickets")).toBeNull();
  });
});
