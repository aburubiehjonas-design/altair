import { type AccessContext, hasPermission } from "@/lib/auth/permissions";
import { type IntentionId, INTENTION, INTENTIONS } from "@/lib/ialtair/intentions";
import { type Definition } from "@/lib/ialtair/savoir";
import { type HelpGuide } from "@/lib/help";
import { type Bloc, type Lien } from "@/lib/ialtair/reponse";
import { type ModuleView, pathHidden } from "@/lib/modules/packs";

/** Ce que cette personne peut demander : droits tenus et module ouvert. */
export const sujetPermis = (ctx: AccessContext, view: ModuleView, id: IntentionId): "oui" | "droit" | "module" => {
  const i = INTENTION[id];
  if (i.page && pathHidden(i.page, view)) return "module";
  return i.droits.every((p) => hasPermission(ctx, p)) ? "oui" : "droit";
};

/** Questions proposées à l'écran : une par sujet permis, dans l'ordre d'utilité pour la direction. */
const ORDRE_EXEMPLES: readonly IntentionId[] = [
  "ca",
  "compte_rendu",
  "anomalies",
  "personnel",
  "rentabilite",
  "prevision_ca",
  "equipe_jour",
  "a_faire",
  "a_payer",
  "plats",
  "livraisons",
  "stock",
  "haccp",
  "hausses",
  "documents",
  "avis",
  "achats",
  "tresorerie",
  "objectif",
  "resultat",
  "planning_propose",
  "absences",
];
/** Dans une application des stores, les exemples de son module passent devant les autres. */
const EXEMPLES_APPLI: Partial<Record<string, readonly IntentionId[]>> = {
  haccp: ["haccp", "a_faire", "documents"],
  planning: ["equipe_jour", "personnel", "absences", "planning_propose"],
  pointeuse: ["equipe_jour", "absences", "personnel"],
  commande: ["livraisons", "stock", "hausses", "achats"],
  marketing: ["avis", "a_faire"],
};
/**
 * Dans l'appli HACCP, un cuisinier n'a que deux sujets permis : l'écran montrait deux questions, alors qu'IA.LTAIR lit tous les
 * registres (tour 136). Chaque question ci-dessous a sa réponse dans `ialtair-registres.ts`.
 */
const EXEMPLES_REGISTRES: readonly { sujet: string; question: string }[] = [
  { sujet: "Produits à jeter", question: "Quels produits périment aujourd'hui ?" },
  { sujet: "Écarts", question: "Quels écarts restent à traiter ?" },
  { sujet: "Refroidissements", question: "Quels refroidissements sont en cours ?" },
  { sujet: "Nettoyage", question: "Quels nettoyages restent à faire ?" },
  { sujet: "Livraisons refusées", question: "Quelles livraisons ont été refusées ?" },
  { sujet: "Listes de contrôle", question: "Quelles checklists il reste ?" },
  { sujet: "Thermomètres", question: "Quand vérifier les thermomètres ?" },
];

export function exemples(
  ctx: AccessContext,
  view: ModuleView,
  n = 8,
  appli = "",
): { sujet: string; question: string }[] {
  const permis = [...new Set([...(EXEMPLES_APPLI[appli] ?? []), ...ORDRE_EXEMPLES])]
    .filter((id) => sujetPermis(ctx, view, id) === "oui")
    .map((id) => ({ sujet: INTENTION[id].label, question: INTENTION[id].exemples[0]! }));
  if (appli === "haccp" && sujetPermis(ctx, view, "haccp") === "oui") permis.splice(1, 0, ...EXEMPLES_REGISTRES);
  return permis.slice(0, n);
}

/** L'exemple grisé du champ : « Le CA d'hier ? » finissait en refus pour un cuisinier (tour 136). */
export const indiceQuestion = (ctx: AccessContext, view: ModuleView, appli = ""): string =>
  appli === "haccp" && sujetPermis(ctx, view, "haccp") === "oui"
    ? "Les produits à jeter ?"
    : sujetPermis(ctx, view, "ca") === "oui"
      ? "Le CA d’hier ?"
      : "Votre question";

export const bloc = (b: Partial<Bloc> & Pick<Bloc, "sujet" | "titre" | "texte">): Bloc => ({
  portee: null,
  certitude: "absente",
  ...b,
});
export const ECRIRE: Lien = { href: "/idees?depuis=/ialtair", label: "Écrire à l'équipe ALTAIR" };

export function blocDefinition(def: Definition, view: ModuleView): Bloc {
  return bloc({
    sujet: "definition",
    titre: def.titre,
    texte: def.texte,
    certitude: def.certitude ?? "sure",
    ...(def.formule ? { points: [`Calcul : ${def.formule}.`] } : {}),
    ...(def.source ? { sources: [def.source.label] } : {}),
    liens: [
      ...(def.source ? [{ href: def.source.url, label: "Lire la source officielle" }] : []),
      ...(def.page && !pathHidden(def.page.href, view) ? [def.page] : []),
    ],
  });
}

/** Les étapes d'un guide de l'Aide, telles qu'elles y sont écrites. */
export const blocGuide = (guides: readonly HelpGuide[], sur: boolean): Bloc => {
  const [g, autre] = guides;
  return bloc({
    sujet: "page",
    titre: g!.title,
    texte: sur
      ? "Voici comment faire dans ALTAIR."
      : "Je ne suis pas certain d'avoir bien compris. Voici le guide de l'Aide le plus proche.",
    points: g!.steps.map((etape, i) => `${i + 1}. ${etape}`),
    certitude: sur ? "sure" : "partielle",
    ...(g!.tip ? { aSavoir: [g!.tip] } : {}),
    liens: [
      { href: g!.href, label: g!.open },
      { href: `/aide/${g!.slug}`, label: "Voir ce guide" },
      ...(autre ? [{ href: `/aide/${autre.slug}`, label: autre.title }] : []),
    ],
  });
};

export const capacites = (ctx: AccessContext, view: ModuleView): Bloc => {
  const sujets = INTENTIONS.filter(
    (i) => i.exemples.length && i.id !== "capacites" && sujetPermis(ctx, view, i.id) === "oui",
  );
  return bloc({
    sujet: "capacites",
    titre: "Ce que je sais faire",
    texte:
      "Je lis les données que vous voyez déjà dans ALTAIR et je vous réponds avec le calcul et sa source. Je fonctionne avec des règles et des calculs, sans service d'intelligence artificielle : si je ne comprends pas, je le dis.",
    certitude: "sure",
    tableau: { colonnes: ["Sujet", "Exemple de question"], lignes: sujets.map((i) => [i.label, i.exemples[0]!]) },
    aSavoir: ["Je ne modifie rien et je n'envoie rien : vous confirmez toujours vous-même, dans la page concernée."],
  });
};
