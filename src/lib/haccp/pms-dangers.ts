/** Plan de maîtrise sanitaire, partie 3 : analyse des dangers et points de maîtrise. */
import { OIL_POLAR_MAX, OIL_TEMP_MAX, formatTemperature } from "./rules";
import { COOLING_LIMIT, COOLING_RULE_SCOPE, coolingMethodLabel } from "./cooling";
import { buildDiagram, CCP_QUESTIONS, deduceFamilies, resolveFamilies } from "./ccp";
import { type PmsBlock, type PmsSection, type PmsInput, rule, receptionMax, section } from "./pms-commun";

/** Étapes communes à tout restaurant : danger, maîtrise, limite, surveillance et action corrective. */
const ETAPES_COMMUNES: string[][] = [
  [
    "Réception",
    "Microbes (rupture de la chaîne du froid), corps étrangers",
    "Contrôle de chaque livraison",
    `Frais ${receptionMax("frais_global")} max, surgelés ${receptionMax("surgele")} max`,
    "Réceptions, à chaque livraison",
    "Refus ou isolement, fournisseur prévenu",
  ],
  [
    "Stockage au froid",
    "Multiplication des microbes",
    "Équipements à la bonne plage, produits filmés et étiquetés",
    "Plage réglée par équipement",
    "Relevés, chaque jour",
    "Produits déplacés, évaluation, réparateur appelé",
  ],
  [
    "Préparation",
    "Contamination croisée (cru / cuit, allergènes), multiplication",
    "Marche en avant, plans de travail nettoyés, temps hors froid le plus court",
    "-",
    "Listes de contrôle, Nettoyage",
    "Produit jeté si doute",
  ],
  [
    "Cuisson",
    "Survie des microbes",
    "Cuisson à cœur suffisante",
    `Chaud : ${rule("coeur_chaud")}`,
    "Températures produit",
    "Cuisson prolongée",
  ],
  [
    "Refroidissement rapide",
    "Multiplication des spores (ex. Clostridium perfringens)",
    "Cellule ou bain glacé, petites quantités",
    `De ${formatTemperature(COOLING_LIMIT.startTemp)} à moins de ${formatTemperature(COOLING_LIMIT.targetTemp)} en moins de ${COOLING_LIMIT.maxMinutes / 60} h (${COOLING_RULE_SCOPE})`,
    "Refroidissement, courbe mesurée",
    "Produit jeté si le délai est dépassé",
  ],
  [
    "Remise en température",
    "Survie des microbes",
    "Remise en température rapide",
    rule("remise_en_temperature"),
    "Températures produit",
    "Prolonger ; jeter si le délai est dépassé",
  ],
];

/** Tableau des dangers : le maintien au chaud et la friture n'y sont que si l'établissement a l'équipement. */
function etapesDangers(input: PmsInput): string[][] {
  const hasFryer = input.equipment.some((x) => x.kind === "friteuse");
  const hasHot = input.equipment.some((x) => x.kind === "maintien_chaud");
  const rows = [...ETAPES_COMMUNES];
  if (hasHot)
    rows.push([
      "Maintien au chaud",
      "Multiplication des microbes",
      "Bain-marie, étuve",
      `${formatTemperature("63")} au moins (arrêté du 21 décembre 2009)`,
      "Relevés",
      "Réchauffer ou jeter selon la durée",
    ]);
  if (hasFryer)
    rows.push([
      "Friture",
      "Huile dégradée (composés polaires)",
      "Contrôle et changement de l'huile",
      `Composés polaires ${OIL_POLAR_MAX} % au plus ; température ${formatTemperature(OIL_TEMP_MAX)} au plus (recommandation)`,
      "Huiles de friture",
      "Huile changée",
    ]);
  rows.push([
    "Conservation des préparations",
    "Multiplication des microbes",
    "Étiquette avec date de fabrication et DLC",
    "Durées de conservation de l'établissement",
    "Étiquettes DLC, Traçabilité",
    "Produit jeté à la date limite",
  ]);
  return rows;
}

type Familles = ReturnType<typeof resolveFamilies>;

/** Méthodes de refroidissement rapide réglées, ou ce qui manque. */
function refroidissement(input: PmsInput, fam: Familles): PmsBlock[] {
  const b: PmsBlock[] = [];
  if (input.coolingMethods.length)
    b.push({
      kind: "table",
      columns: ["Méthode de refroidissement", "Type", "Cible", "Quantité max"],
      rows: input.coolingMethods.map((m) => [
        m.name,
        coolingMethodLabel(m.method),
        `${formatTemperature(m.targetTemp)} en ${m.maxMinutes} min`,
        m.maxQuantityKg ? `${m.maxQuantityKg.replace(".", ",")} kg` : "-",
      ]),
    });
  else if (fam.codes.includes("liaison_froide"))
    b.push({
      kind: "missing",
      text: "Aucune méthode de refroidissement rapide réglée (cellule, bain glacé).",
      href: "/haccp/refroidissement",
      action: "Régler une méthode",
    });
  // Rien n'est cuit à l'avance puis refroidi : le plan ne peut pas exiger une méthode (C01-179).
  else
    b.push({
      kind: "verify",
      text: "Aucune méthode de refroidissement rapide réglée : à confirmer si rien n'est cuit à l'avance puis refroidi. Sinon, régler la méthode (cellule, bain glacé).",
      href: "/haccp/refroidissement",
      action: "Régler une méthode",
    });
  return b;
}

/** Diagramme de fabrication de chaque famille de production et classement de ses étapes. */
function diagrammes(input: PmsInput, fam: Familles): PmsBlock[] {
  const b: PmsBlock[] = [];
  b.push({
    kind: "text",
    text: `Familles de production${fam.deduced ? " (déduites des réglages)" : ""} et points critiques. Dangers : B biologique, C chimique, P physique, A allergène. Arbre de décision : Q1 ${CCP_QUESTIONS[0]} Q2 ${CCP_QUESTIONS[1]} Q3 ${CCP_QUESTIONS[2]} Q4 ${CCP_QUESTIONS[3]} Q1 non ou Q3 non : BPH ; Q2 oui ou Q4 non : CCP ; Q4 oui : PRPo.`,
  });
  const yn = (a: boolean[]) => a.map((v, i) => `Q${i + 1} ${v ? "oui" : "non"}`).join(", ");
  for (const code of fam.codes) {
    const d = buildDiagram(code, input.method?.answers)!;
    const diagram = `Diagramme « ${d.label} » : ${d.steps.map((s) => s.label).join(" → ")}.`;
    b.push(
      d.confirmed
        ? { kind: "text", text: diagram }
        : { kind: "verify", text: `${diagram} Réponses types proposées par ALTAIR, à confirmer.` },
    );
    b.push({
      kind: "table",
      columns: ["Étape", "Dangers", "Arbre", "Classement", "Limite, surveillance, action"],
      rows: d.steps.map((s) => [
        s.label,
        s.dangers,
        yn(s.answers),
        `${s.cls} : ${s.why}`,
        s.cls === "BPH" ? "Bonnes pratiques (section 2)" : `${s.limit} · ${s.monitoring} · ${s.action}`,
      ]),
    });
  }
  return b;
}

/** 3. Plan HACCP. */
export function planHaccp(input: PmsInput): PmsSection {
  const b: PmsBlock[] = [];
  b.push({
    kind: "verify",
    text: "Analyse des dangers type d'un restaurant, proposée par ALTAIR : la relire étape par étape et l'adapter à la carte et aux méthodes de l'établissement (guide de bonnes pratiques d'hygiène de la restauration comme référence).",
  });
  b.push({
    kind: "table",
    columns: ["Étape", "Danger", "Mesure de maîtrise", "Limite", "Surveillance (ALTAIR)", "Action corrective"],
    rows: etapesDangers(input),
  });
  // HX-06 : diagramme de fabrication par famille de production et classement de chaque étape (arbre de décision).
  const fam = resolveFamilies(
    input.method?.families ?? null,
    deduceFamilies({
      equipmentKinds: input.equipment.map((x) => x.kind),
      coolingMethods: input.coolingMethods.length,
    }),
  );
  b.push(...refroidissement(input, fam), ...diagrammes(input, fam));
  b.push({
    kind: "team",
    text: "Les limites sont rappelées à l'écran au moment de la saisie : une valeur hors limite ouvre une action corrective à remplir sur place.",
  });
  return section("plan-haccp", "3", "Analyse des dangers et points de maîtrise (plan HACCP)", b);
}
