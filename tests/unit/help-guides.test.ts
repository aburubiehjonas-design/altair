import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { PAGE_GUIDES, chosenFor } from "@/lib/help/page-guides";
import { myHelpHref, mySpacePage } from "@/components/help/open";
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
  missingAnswer,
  searchHelp,
  termsForPage,
} from "@/lib/help";

const plain = (s: string) =>
  s
    .replace(/&apos;|&#39;|’/g, "'")
    .replace(/&nbsp;|\u00a0|\u202f/g, " ")
    .replace(/&laquo;|&raquo;/g, "")
    .replace(/\{" "\}/g, " ")
    .replace(/\s+/g, " ");
/** Un libellé cité seulement dans un commentaire du code n'est pas à l'écran. */
const withoutComments = (s: string) => s.replace(/(^|[\s{(])\/\*[\s\S]*?\*\//g, "$1").replace(/(^|\s)\/\/ .*$/gm, "$1");

type Source = { text: string; imports: string[] };
const sources = new Map<string, Source>();
/** Un fichier de l'interface et ce qu'il importe, sauf l'aide elle-même (un libellé inventé se validerait tout seul). */
function load(file: string): Source {
  const known = sources.get(file);
  if (known) return known;
  const raw = readFileSync(file, "utf8");
  const imports = [...raw.matchAll(/(?:from|import\(|import)\s*"((?:@\/|\.)[^"]+)"/g)].flatMap(([, spec]) => {
    const base = spec!.startsWith("@/") ? join("src", spec!.slice(2)) : join(dirname(file), spec!);
    const found = [`${base}.tsx`, `${base}.ts`, join(base, "index.tsx"), join(base, "index.ts")].find(existsSync);
    return found && !/lib\/(help|releases)/.test(found) ? [found] : [];
  });
  const s = { text: plain(withoutComments(raw)), imports };
  sources.set(file, s);
  return s;
}
const pagesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? pagesUnder(p) : f === "page.tsx" ? [p] : [];
  });
/** Le texte d'une page, de ses sous-pages, de ses cadres et de tout ce qu'elles importent. */
function screen(href: string): string {
  const page = pageFile(href)!;
  const queue = href === "/" ? [page] : pagesUnder(dirname(page));
  for (let d = dirname(page); d.startsWith("src/app"); d = dirname(d))
    if (existsSync(join(d, "layout.tsx"))) queue.push(join(d, "layout.tsx"));
  const seen = new Set<string>();
  for (let f = queue.pop(); f; f = queue.pop()) {
    if (seen.has(f)) continue;
    seen.add(f);
    queue.push(...load(f).imports);
  }
  return [...seen].map((f) => load(f).text).join("\n");
}
/** Gestes qui se finissent sur une autre page, ouverte depuis celle du guide. */
const NEXT_PAGE: Record<string, string> = {
  "recopier-une-publication": "/reseaux-sociaux/[id]",
  "corriger-des-heures-comptees-deux-fois": "/pointeuse/emargement",
  "changer-un-produit": "/stocks/produits/[id]",
  "changer-une-fiche-de-poste": "/administratif/postes/[id]",
  "changer-une-liste-de-controle": "/haccp/checklists/modeles",
  "corriger-une-publication-facebook-en-ligne": "/reseaux-sociaux/[id]",
  "prendre-un-stagiaire": "/equipe/[id]",
  "ranger-une-operation-et-les-suivantes": "/banque/operations/[id]",
  "annuler-une-liste-de-controle-remplie": "/haccp/checklists/resultats/[id]",
  "corriger-une-actualite-avant-envoi": "/reputation/actualites/[id]",
  "donner-une-carte-de-fidelite-a-un-client": "/carte/[code]",
  "retirer-une-fiche-de-poste": "/administratif/postes/[id]",
  "annuler-une-commande-groupee": "/achats/commandes-groupees/[id]",
  "envoyer-sa-publication-xiaohongshu": "/xiaohongshu/publier/[id]",
  "preparer-xiaohongshu": "/xiaohongshu/preparer",
  "voir-ce-que-rapporte-un-plat": "/menus/[id]",
  "retrouver-un-document-dun-salarie": "/equipe/[id]",
  "ecrire-son-numero-client": "/fournisseurs/[id]",
  "noter-un-rendez-vous-dentretien": "/administratif/pannes/[id]",
  "ajouter-une-facture-dentretien": "/administratif/pannes/[id]",
  "suivre-la-bande-dheures": "/planning/bande-heures",
  "comprendre-un-ecart-avec-la-caisse": "/ventes/caisse",
  "rendre-les-jours-feries-travailles": "/equipe/conges/[id]",
  "compter-le-repos-du-travail-de-nuit": "/equipe/conges/[id]",
  "donner-un-prix-a-un-produit": "/stocks/produits/[id]",
  "montrer-les-allergenes": "/stocks/produits/[id]",
  "recevoir-une-livraison": "/achats/commandes",
  "voir-les-hausses-de-prix": "/achats/reglages",
  "envoyer-une-newsletter": "/marketing/[id]",
  "lancer-une-carte-de-fidelite": "/carte/[code]",
  "tamponner-une-carte-de-fidelite": "/carte/[code]",
  "faire-un-dossier-pour-la-banque": "/administratif/controles/[code]",
  "suivre-une-panne": "/maintenance/pannes/[id]",
  "relier-une-tablette": "/login",
  "relier-une-tablette-de-commande": "/login",
  "installer-la-pointeuse": "/login",
  "annuler-un-depot-de-bulletins": "/rh/bulletins/[id]",
  "demander-un-avoir": "/achats/avoirs/[id]",
  "importer-un-inventaire": "/stocks/inventaires/[id]",
  "distribuer-les-bulletins": "/rh/bulletins/[id]",
  "commander-pour-plusieurs-restaurants": "/achats/commandes-groupees/[id]",
  "faire-une-facture-client": "/finance/factures/clients/nouvelle",
  "annuler-une-commande": "/achats/commandes/[id]",
  "supprimer-une-societe": "/administration/societes/[id]/supprimer",
  "refuser-un-devis-de-reparation": "/maintenance/pannes/[id]",
  "annuler-une-intervention": "/maintenance/pannes/[id]",
  "dire-toujours-en-panne": "/maintenance/pannes/[id]",
  "appeler-le-depanneur": "/maintenance/pannes/[id]",
  "ajouter-les-jours-de-fractionnement": "/equipe/conges/[id]",
  "corriger-une-livraison-controlee": "/haccp/receptions/[id]",
  "supprimer-un-comptage-en-cours": "/stocks/inventaires/[id]",
  "annuler-un-transfert": "/stocks/transferts/[id]",
  "retirer-une-actualite-de-google": "/reputation/actualites/[id]",
  "arreter-une-reponse-a-un-avis": "/reputation/[id]",
  "signer-un-document": "/mon-planning/documents/signer/[id]",
  "signer-avec-un-code-recu-par-e-mail": "/mon-planning/documents/signer/[id]",
};

const pageFile = (href: string) =>
  ["src/app/(app)", "src/app"].map((r) => join(r, href === "/" ? "" : href, "page.tsx")).find(existsSync) ?? null;

/**
 * Exemples de recherche et mots d'un document, pas des boutons. « Comme lundi toute la semaine » est écrit par le code avec
 * le nom du premier jour (`horaires-page.tsx`), vérifié dans `help-tour-256.test.ts`.
 */
const NOT_LABELS = new Set(["frigo", "commande", "Comme lundi toute la semaine"]);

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

  it("chaque libellé entre « » est à l'écran de la page du guide, pas seulement ailleurs dans ALTAIR", () => {
    const missing = HELP_GUIDES.flatMap((g) => {
      const labels = [...g.steps, g.tip ?? ""].flatMap(quotedLabels).filter((l) => !NOT_LABELS.has(l));
      if (!labels.length) return [];
      const text = screen(g.href) + (NEXT_PAGE[g.slug] ? screen(NEXT_PAGE[g.slug]!) : "");
      return labels.filter((l) => !text.includes(plain(l))).map((l) => `${g.slug} (${g.href}) : « ${l} »`);
    });
    expect(missing).toEqual([]);
  }, 180_000);

  it("tour 109 : une étape qui dit d'enregistrer ou de valider nomme le bouton à toucher", () => {
    // Le guide des bulletins disait « déposez » et s'arrêtait avant « Distribuer » : personne ne les recevait.
    // Hors d'ALTAIR (navigateur, tableur), ou bouton différent selon la page : pas de nom à donner.
    const ailleurs = new Set([
      "retrouver-un-texte-non-enregistre",
      "imprimer-ou-envoyer-une-page",
      "faire-mon-attestation-employeur",
      "importer-un-releve-de-banque",
      "retirer-une-absence-notee-par-erreur",
    ]);
    const vagues = HELP_GUIDES.filter((g) => !ailleurs.has(g.slug)).flatMap((g) =>
      g.steps
        // Tour 111 : « Oui, Non…, puis enregistrez » citait autre chose que le bouton. Une étape ne finit pas par le geste.
        .filter(
          (s) =>
            (/\b(enregistrez|validez)\b/i.test(s) && !quotedLabels(s).length) ||
            /(?<!')\b(enregistrez?|validez?|appliquez?|lancez l'import)\.$/i.test(s),
        )
        .map((s) => `${g.slug} : ${s}`),
    );
    expect(vagues).toEqual([]);
  });

  it("tour 38 : un geste rangé dans un bloc replié au téléphone nomme ce bloc, avant le geste", () => {
    // `PhoneFold` : ouvert sur ordinateur, replié au téléphone. Sans son nom, l'étape cite un bouton que l'on ne voit pas.
    const split = (file: string) => {
      const raw = withoutComments(readFileSync(file, "utf8"));
      const { imports } = load(file);
      // Page rangée en morceaux : ce qui se lit dans un autre morceau de la même page se voit sans ouvrir le bloc.
      const voisins = imports.filter((f) => dirname(f) === dirname(file)).map((f) => load(f).text);
      const inside: { name: string; text: string }[] = [];
      const outside = raw.replace(/<PhoneFold[^>]*?label="([^"]+)"[\s\S]*?<\/PhoneFold>/g, (block, name: string) => {
        const parts = [...block.matchAll(/<([A-Z]\w+)/g)].map((m) => m[1]!).filter((c) => c !== "PhoneFold");
        const made = new RegExp(`export (async )?function (${parts.join("|")})\\b`);
        const used = parts.length
          ? imports.filter((f) => !/components\/ui\//.test(f) && made.test(readFileSync(f, "utf8")))
          : [];
        inside.push({ name, text: plain(block) + used.map((f) => load(f).text).join(" ") });
        return "";
      });
      return { inside, outside: plain(outside) + voisins.join(" ") };
    };
    // Le bouton « Noter un passage » de l'en-tête ouvre lui-même le bloc ; l'accueil regroupe tous les modules ;
    // « Créer le fournisseur » se touche sur la page de création, sans bloc.
    // Le formulaire d'une méthode sert deux fois : dans le bloc pour l'ajouter, sous « Modifier » pour la changer.
    const known = new Set([
      "suivre-les-nuisibles",
      "personnaliser-laccueil",
      "ajouter-un-fournisseur",
      "changer-une-methode-de-refroidissement",
    ]);
    const missing = HELP_GUIDES.filter((g) => !known.has(g.slug)).flatMap((g) => {
      const files = new Set(pagesUnder(dirname(pageFile(g.href)!)).flatMap((f) => [f, ...load(f).imports]));
      const all = [...g.steps, g.tip ?? ""].flatMap(quotedLabels);
      return [...files]
        .filter((f) => readFileSync(f, "utf8").includes("<PhoneFold"))
        .flatMap((file) => {
          const { inside, outside } = split(file);
          // Le bloc se nomme avant le geste : une étape lue dans l'ordre ne cherche jamais un bouton encore caché.
          const opened = (name: string, l: string) => all.includes(name) && all.indexOf(name) < all.indexOf(l);
          return inside.flatMap((f) =>
            all
              .filter(
                (l) =>
                  l !== f.name &&
                  !opened(f.name, l) &&
                  l.length > 9 &&
                  f.text.includes(plain(l)) &&
                  !outside.includes(plain(l)),
              )
              .map((l) => `${g.slug} (${file}) : « ${l} » est dans « ${f.name} »`),
          );
        });
    });
    expect(missing).toEqual([]);
  }, 180_000);

  it("tour 53 : un bouton d'envoi cité ne laisse pas de champ obligatoire sous silence", () => {
    // « Publier une nouvelle version » sans motif ne publie rien : le guide doit parler de chaque case obligatoire.
    // Relus à la main : la case est déjà remplie, ou le guide la dit avec d'autres mots (« un nom », « les dates »).
    const known = new Set([
      "suivre-les-nuisibles",
      "noter-une-saisie-sur-salaire",
      "ajouter-une-charge-fixe",
      "noter-une-depense-a-venir",
      "demander-une-absence",
      "demander-un-acompte",
    ]);
    const key = (x: string) =>
      plain(x)
        .toLowerCase()
        .normalize("NFD")
        .replace(/[^a-z0-9 ]/g, "");
    const missing = HELP_GUIDES.flatMap((g) => {
      const said = key([...g.steps, g.tip ?? ""].join(" "));
      const files = new Set(pagesUnder(dirname(pageFile(g.href)!)).flatMap((f) => [f, ...load(f).imports]));
      const forms = [...files].flatMap((f) => [
        ...withoutComments(readFileSync(f, "utf8")).matchAll(/<ActionForm\b[\s\S]*?(?:<\/ActionForm>|\n\s*\/>)/g),
      ]);
      return g.steps.flatMap(quotedLabels).flatMap((l) => {
        const lost = forms
          .filter(([f]) => f.includes(`submit="${l}"`) || f.includes(`submit="${l.replaceAll("'", "&apos;")}"`))
          .map(([f]) =>
            [...f.matchAll(/<Label[^>]*\brequired\b[^>]*>\s*([^<{]+)/g)]
              .map((m) => m[1]!.trim())
              .filter(
                (r) =>
                  !key(r)
                    .split(" ")
                    .some((w) => w.length > 2 && said.includes(w.slice(0, 5))),
              ),
          );
        // Deux formulaires au même bouton : il suffit que le guide en décrive un.
        return lost.length && lost.every((x) => x.length) && !known.has(g.slug)
          ? [`${g.slug} : « ${l} » demande aussi ${lost[0]!.join(", ")}`]
          : [];
      });
    });
    expect(missing).toEqual([]);
  }, 180_000);

  it("chaque guide mène à une vraie page et demande le droit de cette page", () => {
    for (const g of HELP_GUIDES) {
      const f = pageFile(g.href);
      expect(f, `${g.slug} → ${g.href}`).not.toBeNull();
      const need = readFileSync(f!, "utf8").match(/requirePage\(\s*"([a-z]+\.[a-z]+)"/)?.[1];
      if (need) expect(g.needs as readonly string[], `${g.slug} : droit de ${g.href}`).toContain(need);
    }
  });

  it("chaque page fixe a au moins un guide à elle, pas seulement ceux de la page au-dessus", () => {
    const SANS_GUIDE =
      /^\/(aide|moi|nouveautes|plateforme|rh\/entretiens|produits\/credits|notifications\/(historique|modeles))(\/|$)/;
    const files = execFileSync("git", ["ls-files", "src/app/(app)"], { encoding: "utf8" }).split("\n");
    const pages = files
      .filter((f) => f.endsWith("/page.tsx") && !f.includes("["))
      .filter(
        (f) =>
          !/redirect(KeepingQuery)?\(/.test(readFileSync(f, "utf8")) || /<PageHeader/.test(readFileSync(f, "utf8")),
      )
      .map((f) => f.replace("src/app/(app)", "").replace("/page.tsx", ""))
      .filter((p) => p && !SANS_GUIDE.test(p));
    expect(pages.length).toBeGreaterThan(150);
    const own = (p: string) => HELP_GUIDES.some((g) => g.href === p || g.pages?.some((x) => pageMatches(x, p)));
    expect(pages.filter((p) => !own(p))).toEqual([]);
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
  it("tour 63 : six pages qui n'avaient pas leur guide", () => {
    expect(slugs("/rh/presence")[0]).toBe("voir-la-feuille-de-presence");
    expect(slugs("/stocks/ecarts")[0]).toBe("comprendre-un-ecart-de-stock");
    expect(slugs("/banque/import")[0]).toBe("importer-un-releve-de-banque");
    expect(slugs("/reputation/actualites/reglages")[0]).toBe("publier-automatiquement-sur-google");
    expect(slugs("/reputation/anciens-avis")[0]).toBe("repondre-aux-anciens-avis");
    expect(slugs("/referencement/presence")[0]).toBe("verifier-ses-infos-en-ligne");
  });
  it("une page de détail reprend la page au-dessus", () => {
    expect(slugs("/achats/avoirs/0b6e")).toContain("demander-un-avoir");
    expect(slugs("/stocks/pertes/12/photo")).toContain("declarer-une-perte");
  });
  it("une fiche ouverte propose les gestes de cette fiche", () => {
    const id = "0b6e1c2a-1111-4222-8333-444455556666";
    // « administratif/pannes/… » est la fiche d'un équipement ; la panne s'ouvre sous « maintenance/pannes/… » (tour 114).
    expect(slugs(`/administratif/pannes/${id}`)[0]).toBe("prevoir-lentretien-dun-equipement");
    expect(slugs(`/maintenance/pannes/${id}`)[0]).toBe("suivre-une-panne");
    expect(slugs(`/achats/commandes/${id}`)).toContain("annuler-une-commande");
    expect(slugs(`/achats/commandes/recurrentes/${id}`)[0]).toBe("programmer-une-commande-habituelle");
    expect(slugs(`/administration/societes/${id}/supprimer`)[0]).toBe("supprimer-une-societe");
    expect(slugs(`/equipe/conges/${id}`)[0]).toBe("corriger-un-solde-de-conges");
    expect(slugs(`/equipe/${id}?onglet=documents`)[0]).toBe("faire-signer-un-contrat");
  });
  it("Mon espace : l'aide sait de quelle page le salarié vient, et rien d'autre", () => {
    expect(myHelpHref("/mon-planning/documents")).toBe("/mon-planning/aide?depuis=%2Fmon-planning%2Fdocuments");
    for (const p of [
      "",
      "/mon-planning/aide",
      "/finance",
      "//exemple.fr",
      "/mon-planning/../finance",
      "/mon-planningx",
    ])
      expect(mySpacePage(p), p).toBeNull();
    expect(slugs("/mon-planning/compte")[0]).toBe("changer-mon-mot-de-passe");
    expect(slugs("/mon-planning/documents")[0]).toBe("trouver-ma-fiche-de-paie");
  });
  it("une page fixe n'est pas prise pour une fiche", () => {
    expect(chosenFor("/equipe/employeur")).not.toEqual(chosenFor("/equipe/12"));
    expect(chosenFor("/equipe/conges/employeur")).toEqual([]);
    expect(chosenFor("/constructor")).toEqual([]);
    expect(slugs("/achats/prix/hausses")).toContain("negocier-un-prix");
  });
  it("sans le droit, la règle générale reprend", () => {
    const vue = HELP_GUIDES.filter((g) => g.slug === "relier-pennylane");
    expect(guidesForPage("/finance/factures", vue).map((g) => g.slug)).toEqual(["relier-pennylane"]);
    expect(guidesForPage("/finance/factures", [])).toEqual([]);
  });
  it("tour 92 : deux guides n'ont jamais le même titre", () => {
    const titles = HELP_GUIDES.map((g) => `${g.area === "salarie"} ${g.title.toLowerCase()}`);
    expect(titles.filter((t, i) => titles.indexOf(t) !== i)).toEqual([]);
  });
  it("tour 89 : le geste principal d'une page vient en premier", () => {
    const first = (p: string) => guidesForPage(p, HELP_GUIDES)[0]?.slug;
    expect(first("/marketing")).toBe("envoyer-une-newsletter");
    expect(first("/achats/mercuriales")).toBe("comparer-les-prix");
    expect(first("/haccp/temperatures")).toBe("relever-les-temperatures");
    expect(first("/haccp/receptions")).toBe("controler-une-livraison");
    expect(first("/stocks/transferts")).toBe("transferer-un-produit");
    expect(first("/finance/charges")).toBe("ajouter-une-charge-fixe");
  });
  it("les listes choisies citent des guides et des pages qui existent", () => {
    for (const [page, list] of Object.entries(PAGE_GUIDES)) {
      expect(new Set(list).size, page).toBe(list.length);
      expect(list.length, page).toBeLessThanOrEqual(5);
      for (const slug of list) {
        const g = guideBySlug(slug);
        expect(g, `${page} : ${slug}`).not.toBeNull();
        expect(g!.href.startsWith("/mon-planning"), `${page} : ${slug}`).toBe(page.startsWith("/mon-planning"));
      }
      const parts = page.split("/").slice(1);
      const base = page.startsWith("/mon-planning") ? "src/app" : "src/app/(app)";
      const dir = parts.reduce<string | null>((d, part) => {
        if (d === null) return null;
        const name = part === "[id]" ? readdirSync(d).find((x) => /^\[\w+\]$/.test(x)) : part;
        return name && existsSync(`${d}/${name}`) ? `${d}/${name}` : null;
      }, base);
      expect(dir && existsSync(`${dir}/page.tsx`), `page introuvable : ${page}`).toBe(true);
    }
  });
  it("l'accueil propose les premiers pas, une page inconnue rien", () => {
    expect(slugs("/")[0]).toBe("bien-demarrer");
    expect(slugs("/page-inconnue")).toEqual([]);
  });
  it("les mots de la page", () => {
    expect(termsForPage("/finance/previsions").map((t) => t.slug)).toContain("seuil-de-rentabilite");
    expect(termsForPage("/page-inconnue")).toEqual([]);
  });
  it("les mots d'une fiche ne débordent pas sur les pages voisines", () => {
    const terms = (p: string) => termsForPage(p).map((t) => t.term);
    expect(terms("/equipe/0b6e1c2a")).toContain("RQTH");
    expect(terms("/equipe/demandes")).not.toContain("RQTH");
    expect(terms("/menus/allergenes")).toEqual([]);
    expect(terms("/achats/commandes/0b6e1c2a")).toContain("Reliquat de commande");
  });
  it("un bouton que la page retire (choix appliqué tout de suite) n'est cité par aucun guide (tour 45)", () => {
    const wrong = HELP_GUIDES.filter((g) => {
      const page = [`src/app/(app)${g.href}/page.tsx`, `src/app${g.href}/page.tsx`].find((p) => existsSync(p));
      const src = page ? readFileSync(page, "utf8") : "";
      const quoted = g.steps.flatMap((x) => quotedLabels(x));
      return (
        (src.includes("<SubmitOnChange") && quoted.includes("Afficher")) ||
        (src.includes("<TeamFiltersForm") && quoted.includes("Filtrer"))
      );
    }).map((g) => g.slug);
    expect(wrong).toEqual([]);
  });
  it("motifs et chemins", () => {
    expect(pageMatches("/equipe/[id]", "/equipe/0b6e")).toBe(true);
    expect(pageMatches("/equipe/[id]", "/equipe/employeur")).toBe(false);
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
    // Questions du contre-audit (CA17-01 à 03) et du lot 2.
    ["arrêt maladie", "poser-une-absence"],
    ["poser un congé pour un serveur", "poser-une-absence"],
    ["inviter mon associé", "inviter-un-collegue"],
    ["un employé a oublié de badger", "corriger-un-pointage"],
    ["supprimer un salarié", "enregistrer-un-depart"],
    ["commander du poisson", "passer-une-commande"],
    ["imprimer le planning", "imprimer-le-planning"],
    ["réservation en ligne", "prendre-des-reservations-en-ligne"],
    ["carte de fidélité", "lancer-une-carte-de-fidelite"],
    ["publier sur instagram", "publier-sur-instagram"],
    ["départ d'un salarié", "enregistrer-un-depart"],
    ["mon cuisinier démissionne", "enregistrer-un-depart"],
    ["licencier un serveur", "enregistrer-un-depart"],
    ["visite médicale", "suivre-les-visites-medicales"],
    ["mutuelle", "ajouter-une-mutuelle"],
    ["résiliation", "fermer-son-compte"],
    ["résilier mon abonnement", "gerer-son-abonnement"],
    ["un salarié est malade", "poser-une-absence"],
    ["accepter une demande de congé", "repondre-a-une-absence"],
    ["embaucher un serveur", "ajouter-un-salarie"],
    ["ajouter un employé", "ajouter-un-salarie"],
    ["faire un contrat de travail", "ajouter-un-salarie"],
    ["déclarer à l'urssaf", "envoyer-la-dpae"],
    ["contrôle urssaf", "preparer-un-controle-urssaf"],
    ["envoyer les heures à la comptable", "envoyer-la-paie-a-la-comptable"],
    ["donner un accès à ma comptable", "inviter-un-collegue"],
    ["le frigo est trop chaud", "traiter-une-action-corrective"],
    ["température du frigo", "relever-les-temperatures"],
    ["frigo en panne", "signaler-une-panne"],
    ["imprimer une étiquette", "imprimer-une-etiquette-dlc"],
    ["date limite de consommation", "imprimer-une-etiquette-dlc"],
    ["changer l'huile de la friteuse", "controler-lhuile-de-friture"],
    ["nettoyage de la hotte", "cocher-le-nettoyage"],
    ["contrôle d'hygiène", "preparer-un-controle-dhygiene"],
    ["allergènes", "montrer-les-allergenes"],
    ["mon fournisseur a oublié un carton", "demander-un-avoir"],
    ["ajouter un fournisseur", "ajouter-un-fournisseur"],
    ["les prix augmentent", "voir-les-hausses-de-prix"],
    ["faire l'inventaire", "faire-un-inventaire"],
    ["produit jeté", "declarer-une-perte"],
    ["recette", "creer-une-fiche-technique"],
    ["combien coûte un plat", "creer-une-fiche-technique"],
    ["payer une facture", "voir-les-factures-a-payer"],
    ["relier la caisse", "relier-la-caisse"],
    ["relier la banque", "relier-pennylane"],
    ["répondre à un mauvais avis", "repondre-a-un-avis"],
    ["qr code avis", "obtenir-plus-davis"],
    ["envoyer un mail aux clients", "envoyer-une-newsletter"],
    ["fusionner des pdf", "modifier-un-pdf"],
    ["assurance du restaurant", "ranger-les-papiers-du-restaurant"],
    ["relier une tablette", "relier-une-tablette"],
    ["trop de notifications", "choisir-ses-notifications"],
    ["ajouter un deuxième restaurant", "ajouter-un-restaurant"],
    ["télécharger l'application", "installer-les-applications"],
    ["ça ne marche pas", "demander-de-laide"],
    ["document unique", "faire-le-duerp"],
    ["remboursement navigo", "suivre-les-navigo"],
    ["installer la badgeuse", "installer-la-pointeuse"],
    ["masse salariale trop haute", "fixer-les-objectifs-du-planning"],
    ["est-ce que je gagne de l'argent", "savoir-si-je-gagne-de-largent"],
    ["affichage obligatoire", "imprimer-laffichage-obligatoire"],
    ["sonde de température", "brancher-une-sonde"],
    ["comment créer un planning", "faire-le-planning"],
    ["copier le planning de la semaine dernière", "faire-le-planning"],
    ["envoyer le planning aux serveurs", "publier-le-planning"],
    ["mon serveur ne vient plus", "enregistrer-un-depart"],
    ["fin de cdd", "enregistrer-un-depart"],
    ["rupture conventionnelle", "enregistrer-un-depart"],
    ["heures supplémentaires", "envoyer-la-paie-a-la-comptable"],
    ["salarié en retard", "faire-un-avertissement"],
    ["vacances d'un cuisinier", "poser-une-absence"],
    ["arret de travail", "poser-une-absence"],
    ["extra pour samedi soir", "ajouter-un-salarie"],
    ["signer un contrat", "faire-signer-un-contrat"],
    ["bulletin de salaire", "distribuer-les-bulletins"],
    ["acheter de la viande", "passer-une-commande"],
    ["commande automatique toutes les semaines", "programmer-une-commande-habituelle"],
    ["le livreur est là", "recevoir-une-livraison"],
    ["bon de livraison", "recevoir-une-livraison"],
    ["viande avariée à la livraison", "controler-une-livraison"],
    ["rappel de produit", "verifier-les-rappels-de-produits"],
    ["inspecteur sanitaire", "preparer-un-controle-dhygiene"],
    ["nouvelle chambre froide", "ajouter-un-frigo"],
    ["congélateur", "ajouter-un-frigo"],
    ["étiqueteuse", "imprimer-une-etiquette-dlc"],
    ["traçabilité de la viande", "photographier-les-etiquettes"],
    ["décongeler du poisson", "decongeler-un-produit"],
    ["prix de revient", "creer-une-fiche-technique"],
    ["stock", "faire-un-inventaire"],
    ["gaspillage", "declarer-une-perte"],
    ["facture edf", "ajouter-une-charge-fixe"],
    ["chiffre d'affaires du mois", "demander-un-chiffre"],
    ["tresorerie", "suivre-la-tresorerie"],
    ["avis négatif", "repondre-a-un-avis"],
    ["plus d'avis google", "obtenir-plus-davis"],
    ["réserver une table", "prendre-des-reservations-en-ligne"],
    ["photo sur facebook", "publier-sur-instagram"],
    ["kbis", "ranger-les-papiers-du-restaurant"],
    ["je suis perdu", "trouver-une-page"],
    ["par où commencer", "bien-demarrer"],
    ["nouvelle tablette pour la cuisine", "relier-une-tablette"],
    ["exporter mes données", "telecharger-ses-donnees"],
    ["augmenter mes prix", "simuler-un-changement-de-prix"],
    ["imprimante", "choisir-son-imprimante-detiquettes"],
    ["mon apprenti est absent demain", "poser-une-absence"],
    ["congé maternité", "poser-une-absence"],
    ["changer les horaires d'un serveur", "faire-le-planning"],
    ["comment les salariés voient leur planning", "donner-un-acces-a-un-salarie"],
    ["salarié a perdu son mot de passe", "changer-son-mot-de-passe"],
    ["déclarer un accident du travail", "declarer-un-accident-du-travail"],
    ["j'ai reçu une facture par mail", "deposer-une-facture"],
    ["je n'ai pas reçu ma marchandise", "recevoir-une-livraison"],
    ["produit abîmé remboursement", "demander-un-avoir"],
    ["baisser mon food cost", "creer-une-fiche-technique"],
    ["quel est mon bénéfice", "savoir-si-je-gagne-de-largent"],
    ["combien il me reste en banque", "suivre-la-tresorerie"],
    ["relier facebook", "relier-google-et-les-reseaux"],
    ["répondre automatiquement aux avis", "automatiser-les-reponses-aux-avis"],
    ["offre spéciale noël google", "publier-une-actualite-google"],
    ["newsletter", "envoyer-une-newsletter"],
    ["signer un document pdf", "signer-un-pdf"],
    ["les pompiers viennent", "tenir-le-registre-de-securite"],
    ["extincteur", "tenir-le-registre-de-securite"],
    ["oublier de relever les températures", "relever-les-temperatures"],
    ["étiquette pour un plat préparé", "imprimer-une-etiquette-dlc"],
    ["refroidir une sauce", "suivre-un-refroidissement"],
    ["retrouver l'origine d'un produit", "retrouver-un-lot"],
    ["plan de nettoyage", "changer-le-plan-de-nettoyage"],
    ["ouvrir le restaurant le matin check list", "remplir-une-liste-de-controle"],
    ["trouver un fournisseur moins cher", "comparer-les-prix"],
    ["budget nourriture semaine", "fixer-un-budget-dachat"],
    // Tour 3 : questions neuves et CA17-04.
    ["mon cuisinier s'est coupé", "declarer-un-accident-du-travail"],
    ["qui travaille demain", "voir-qui-travaille"],
    ["un client a eu une intoxication", "declarer-une-intoxication"],
    ["fermeture annuelle", "indiquer-les-jours-fermes"],
    ["fermer le restaurant pendant les vacances", "indiquer-les-jours-fermes"],
    ["jour férié", "indiquer-les-jours-fermes"],
    ["un salarié veut un acompte", "traiter-un-acompte"],
    ["combien coûte mon équipe", "voir-le-cout-de-lequipe"],
    ["faire signer un avenant", "faire-un-avenant"],
    ["renouveler un cdd", "faire-un-avenant"],
    ["titre de séjour expiré", "suivre-un-titre-de-sejour"],
    ["ajouter une photo sur google", "mettre-une-photo-sur-la-fiche-google"],
    ["annuler une commande", "annuler-une-commande"],
    ["modifier une commande envoyée", "annuler-une-commande"],
    ["le fournisseur s'est trompé de prix", "demander-un-avoir"],
    ["dératisation", "suivre-les-nuisibles"],
    ["envoyer un message à mes clients", "ecrire-sur-whatsapp"],
    ["demande de groupe", "repondre-a-un-groupe"],
    ["mariage 60 personnes", "repondre-a-un-groupe"],
    ["soirée privée", "repondre-a-un-groupe"],
    ["tva à payer", "prevoir-la-tva"],
    ["combien j'ai vendu hier", "demander-un-chiffre"],
    ["registre du personnel", "telecharger-le-registre-du-personnel"],
    ["extincteurs périmés", "tenir-le-registre-de-securite"],
    ["comparer mes restaurants", "comparer-ses-restaurants"],
    ["j'ai reçu moins que prévu", "recevoir-une-livraison"],
    ["un cuisinier s'en va", "enregistrer-un-depart"],
    ["client allergique", "montrer-les-allergenes"],
    ["prime", "saisir-une-prime"],
    ["prime de noël", "saisir-une-prime"],
    ["signature électronique", "faire-signer-un-contrat"],
    ["salarié malade depuis hier", "poser-une-absence"],
    ["rupture de stock", "regler-les-seuils-de-stock"],
    ["passer un salarié à temps partiel", "faire-un-avenant"],
    ["frigoriste", "trouver-un-numero-utile"],
    ["fuite d'eau", "signaler-une-panne"],
    ["cafards en cuisine", "suivre-les-nuisibles"],
    ["faire une facture client", "faire-une-facture-client"],
    ["stagiaire", "prendre-un-stagiaire"],
  ])("« %s »", (q, slug) => {
    expect(first(q)).toBe(slug);
  });
  it.each(["xylophone", "trampoline", "météo"])("aucun guide plutôt qu'un guide à côté : « %s »", (q) => {
    expect(searchHelp(q, manager).guides).toEqual([]);
  });
  it.each([
    ["maladie", "envoyer-mon-arret-maladie"],
    ["annuler mon congé", "retirer-ma-demande"],
    ["supprimer mon compte", "supprimer-mon-compte"],
    ["je bosse samedi", "voir-mon-planning"],
    ["combien de congés il me reste", "voir-mes-heures"],
    ["poser un congé", "demander-une-absence"],
    ["je serai en retard", "prevenir-dun-retard"],
    ["j'ai oublié de pointer", "prevenir-dun-retard"],
    ["combien d'heures j'ai fait", "voir-mes-heures"],
    ["mes congés restants", "voir-mes-heures"],
    ["changer mon mot de passe", "changer-mon-mot-de-passe"],
    ["changer mon rib", "changer-mes-coordonnees"],
    ["changer mon numéro de téléphone", "changer-mes-coordonnees"],
    ["signer mon contrat", "signer-un-document"],
    ["sans internet", "planning-sans-internet"],
    ["télécharger mes données", "telecharger-mes-donnees"],
    ["je veux une copie de mes pointages", "telecharger-mes-donnees"],
    ["effacer mes données", "supprimer-mon-compte"],
  ])("un salarié qui cherche « %s » trouve son guide", (q, slug) => {
    expect(searchHelp(q, SALARIE_GUIDES).guides[0]?.slug).toBe(slug);
  });
  it.each(["pourboires", "changer la langue", "traduire en anglais", "tickets resto", "ticket restaurant"])(
    "ce qu'ALTAIR ne fait pas est dit franchement : « %s »",
    (q) => {
      const hits = searchHelp(q, manager);
      expect(hits.missing).toMatch(/ALTAIR/);
      expect(hits.guides).toEqual([]);
    },
  );
  it("la phrase « ALTAIR ne gère pas » n'apparaît pas pour le reste", () => {
    expect(searchHelp("ajouter un frigo", manager).missing).toBeNull();
    expect(searchHelp("restaurant", manager).missing).toBeNull();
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
  it("un mot connu n'est pas pris pour une faute de frappe : « acompte » ne propose plus le mot de passe (C08-085)", () => {
    const slugs = searchHelp("acompte", HELP_GUIDES).guides.map((g) => g.title);
    expect(slugs[0]).toBe("Répondre à une demande d'acompte");
    expect(slugs.join()).not.toMatch(/mot de passe|compte relié/);
  });

  it("la recherche générale dit ce qu'ALTAIR ne fait pas (C08-086)", () => {
    expect(missingAnswer("pourboires")).toMatch(/pourboires/);
    expect(missingAnswer("titre restaurant")).toMatch(/titres-restaurant/);
    expect(missingAnswer("mettre un logo sur mes bons de commande")).toMatch(/pas votre logo/);
    // Un PDF se marque soi-même : le guide répond, pas la phrase des contrats.
    for (const q of ["logo sur les pdf avec altair pdf", "mettre un filigrane logo sur les pdf"]) {
      expect(missingAnswer(q)).toBeNull();
      expect(searchHelp(q, HELP_GUIDES).guides.map((g) => g.slug)).toContain("numeroter-ou-marquer-un-pdf");
    }
    expect(missingAnswer("logo sur les contrats")).toMatch(/votre logo/i);
    expect(missingAnswer("un client a glissé dans la salle")).toMatch(/15 ou le 112/);
    expect(missingAnswer("un client est tombé malade")).toBeNull();
    expect(missingAnswer("je veux payer mes salariés")).toMatch(/ne verse pas les salaires/);
    expect(missingAnswer("est-ce que je vais pouvoir payer les salaires")).toBeNull();
    expect(missingAnswer("interdire de pointer en avance")).toMatch(/heure exacte/);
    expect(missingAnswer("un client veut emporter ses restes")).toMatch(/boîte réutilisable/);
    expect(missingAnswer("un client paye en dollars")).toMatch(/monnaie étrangère/);
    expect(missingAnswer("j'ai perdu la clé de la réserve")).toMatch(/ne suit pas les clés/);
    expect(missingAnswer("ventes à emporter")).toBeNull();
    expect(missingAnswer("planning")).toBeNull();
  });
});
