/**
 * Plan de maîtrise sanitaire (PMS, v0.390) : ALTAIR rédige le plan d'un établissement à partir de ce qui est déjà réglé
 * (équipements, plan de nettoyage, listes de contrôle, méthodes de refroidissement, durées de conservation, fournisseurs,
 * contrats nuisibles et laboratoire) et des enregistrements tenus. Fonction pure : la page et le PDF lisent le même plan.
 *
 * Règles :
 * - Une donnée absente est écrite « Donnée manquante », avec la page où la régler. Jamais de valeur inventée.
 * - Les textes types (analyse des dangers, procédures) sont marqués « À valider » : c'est au responsable de les adopter.
 * - Une obligation n'est citée que si un texte la fixe et que ce texte est nommé ; sinon la phrase reste « À valider ».
 * - Ni donnée salarié ni photo : le plan peut être montré à un contrôleur (accès en lecture seule).
 */
import {
  CLEANING_FREQUENCIES,
  EQUIPMENT_KINDS,
  OIL_POLAR_MAX,
  OIL_TEMP_MAX,
  PRODUCT_TEMP_KINDS,
  RECEPTION_CATEGORIES,
  formatRange,
  formatTemperature,
} from "./rules";
import { COOLING_LIMIT, COOLING_RULE_SCOPE, coolingMethodLabel } from "./cooling";
import { buildDiagram, CCP_QUESTIONS, deduceFamilies, resolveFamilies } from "./ccp";

export type PmsStatus = "renseigne" | "a_valider" | "manquant";
export const PMS_STATUS_LABEL: Record<PmsStatus, string> = {
  renseigne: "Renseigné",
  a_valider: "À valider",
  manquant: "Donnée manquante",
};

export type PmsBlock =
  | { kind: "text"; text: string }
  /** Texte type proposé par ALTAIR, à relire et adopter par le responsable. */
  | { kind: "verify"; text: string; href?: string; action?: string }
  /** Donnée absente : ce qui manque et où le régler. */
  | { kind: "missing"; text: string; href: string; action: string }
  /** Vie courante à traiter (action corrective ouverte) : le plan lui-même est complet. */
  | { kind: "todo"; text: string; href: string; action: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; columns: string[]; rows: string[][] }
  /** Consigne courte pour l'équipe qui utilise l'HACCP au quotidien. */
  | { kind: "team"; text: string };

export type PmsSection = { id: string; number: string; title: string; status: PmsStatus; blocks: PmsBlock[] };

export const WATER_SOURCES = [
  { code: "reseau_public", label: "Réseau public d'eau potable" },
  { code: "forage", label: "Puits ou forage privé" },
  { code: "autre", label: "Autre (préciser)" },
] as const;
export const waterSourceLabel = (c: string | null | undefined) =>
  WATER_SOURCES.find((w) => w.code === c)?.label ?? null;

export type PmsInput = {
  establishment: {
    name: string;
    company: string | null;
    addressLine: string | null;
    postalCode: string | null;
    city: string | null;
    siret: string | null;
    apeCode: string | null;
  };
  activity: {
    onSite: boolean | null;
    takeaway: boolean | null;
    delivery: boolean | null;
    seatingCapacity: number | null;
  } | null;
  profile: {
    responsibleName: string | null;
    waterSource: string | null;
    waterNote: string | null;
    wasteNote: string | null;
  } | null;
  equipment: {
    name: string;
    kind: string;
    location: string | null;
    tempTracked: boolean;
    tempMin: string | null;
    tempMax: string | null;
    readingsPerDay: number;
    serviceEveryMonths: number | null;
    servicePartner: string | null;
    sensor: boolean;
  }[];
  cleaning: { zone: string; tasks: { name: string; frequency: string; method: string | null }[] }[];
  checklists: { name: string; moment: string | null; items: number; dueBy: string | null }[];
  coolingMethods: {
    name: string;
    method: string;
    targetTemp: string;
    maxMinutes: number;
    maxQuantityKg: string | null;
  }[];
  shelfLife: {
    recipes: { name: string; days: number | null; storageNote: string | null }[];
    items: { name: string; days: number | null }[];
  };
  suppliers: { name: string; siret: string | null; family: string | null }[];
  /** Fournisseurs écrits à la main sur les contrôles à réception des 12 derniers mois, sans fiche (C01-179). */
  receptionSuppliers?: string[];
  pest: { provider: string; certibiocide: string | null; visitsPerYear: number | null; endsOn: string | null } | null;
  lab: { provider: string; visitsPerYear: number | null; endsOn: string | null } | null;
  /** Enregistrements des 30 derniers jours (annulés exclus). */
  records: { label: string; total: number; nonConform: number | null }[];
  corrective: { total: number; open: number };
  /** HX-06 : familles de production choisies (null = déduites des réglages) et réponses à l'arbre de décision CCP. */
  method?: { families: string[] | null; answers: Record<string, boolean[]> | null } | null;
  today: string;
};

const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
/** Titre du tableau des fournisseurs notés à la réception : il suit les livraisons, hors empreinte du plan. */
export const PMS_RECEPTION_SUPPLIERS = "Fournisseur noté à la réception";
const yesNo = (v: boolean | null | undefined) => (v === null || v === undefined ? null : v);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;
const freqLabel = (c: string) => CLEANING_FREQUENCIES.find((f) => f.code === c)?.label ?? c;
const kindLabel = (c: string) => EQUIPMENT_KINDS.find((k) => k.code === c)?.label ?? c;
const COLD_KINDS = new Set([
  "refrigerateur",
  "chambre_positive",
  "congelateur",
  "chambre_negative",
  "vitrine",
  "saladette",
  "cellule",
]);
const MOMENT: Record<string, string> = {
  ouverture: "à l'ouverture",
  service: "pendant le service",
  fermeture: "à la fermeture",
};
const rule = (code: string) => PRODUCT_TEMP_KINDS.find((k) => k.code === code)!.rule;
const receptionMax = (code: string) => {
  const c = RECEPTION_CATEGORIES.find((k) => k.code === code)!;
  return c.max ? formatTemperature(c.max) : "-";
};

function statusOf(blocks: PmsBlock[]): PmsStatus {
  if (blocks.some((b) => b.kind === "missing")) return "manquant";
  if (blocks.some((b) => b.kind === "verify")) return "a_valider";
  return "renseigne";
}
const section = (id: string, number: string, title: string, blocks: PmsBlock[]): PmsSection => ({
  id,
  number,
  title,
  status: statusOf(blocks),
  blocks,
});

export function buildPms(input: PmsInput): {
  sections: PmsSection[];
  todo: { section: string; text: string; href: string; action: string }[];
  counts: Record<PmsStatus, number>;
} {
  const e = input.establishment;
  const p = input.profile;
  const sections: PmsSection[] = [];

  // 1. Présentation
  {
    const b: PmsBlock[] = [];
    const address = [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    b.push({
      kind: "table",
      columns: ["Rubrique", "Valeur"],
      rows: [
        ["Établissement", e.name],
        ["Société", e.company ?? "Donnée manquante"],
        ["Adresse", address || "Donnée manquante"],
        ["SIRET", e.siret ?? "Donnée manquante"],
        ["Code APE", e.apeCode ?? "Donnée manquante"],
        ["Responsable du plan", p?.responsibleName ?? "Donnée manquante"],
      ],
    });
    if (!address || !e.siret)
      b.push({
        kind: "missing",
        text: "Adresse ou SIRET de l'établissement non renseigné.",
        href: "/administration",
        action: "Compléter l'établissement",
      });
    if (!p?.responsibleName)
      b.push({
        kind: "missing",
        text: "Personne responsable du plan de maîtrise sanitaire non désignée.",
        href: "/haccp/pms#reglages",
        action: "Désigner le responsable",
      });
    const a = input.activity;
    const modes = a
      ? [
          yesNo(a.onSite) ? "service à table ou au comptoir" : null,
          yesNo(a.takeaway) ? "vente à emporter" : null,
          yesNo(a.delivery) ? "livraison" : null,
        ].filter(Boolean)
      : [];
    if (modes.length)
      b.push({
        kind: "text",
        text: `Activité : restauration commerciale, ${modes.join(", ")}${a?.seatingCapacity ? `, ${plural(a.seatingCapacity, "couvert")} assis` : ""}.`,
      });
    else
      b.push({
        kind: "missing",
        text: "Activité de l'établissement (sur place, à emporter, livraison) non renseignée.",
        href: "/haccp/pms#reglages",
        action: "Renseigner l'activité",
      });
    b.push({
      kind: "text",
      text: "Ce plan décrit les mesures prises par l'établissement pour garantir la sécurité sanitaire des aliments (règlement (CE) n° 852/2004 : bonnes pratiques d'hygiène et procédures fondées sur les principes HACCP). Il est rédigé par ALTAIR à partir des réglages et des enregistrements de l'établissement.",
    });
    sections.push(section("presentation", "1", "Présentation de l'établissement", b));
  }

  // 2.1 Personnel
  sections.push(
    section("personnel", "2.1", "Hygiène et formation du personnel", [
      {
        kind: "verify",
        text: "Tenue propre et réservée à la cuisine, cheveux couverts, bijoux retirés, ongles courts ; lavage des mains à l'arrivée, après une pause, après les toilettes, après avoir touché un produit cru, un déchet ou le téléphone. Une personne malade (diarrhée, vomissements, plaie infectée aux mains) le signale avant de prendre son poste et le responsable décide de son affectation.",
      },
      {
        kind: "verify",
        text: "Formation : en restauration commerciale, au moins une personne de l'établissement justifie d'une formation en hygiène alimentaire adaptée (Code rural, art. L233-4 et D233-12 ; arrêté du 12 février 2024, formation de 14 h). Attestation à conserver avec ce plan.",
      },
      {
        kind: "team",
        text: "Chaque nouvel arrivant lit ces règles le premier jour ; le responsable vérifie le lavage des mains pendant le service.",
      },
    ]),
  );

  // 2.2 Locaux et équipements
  {
    const b: PmsBlock[] = [];
    const eq = input.equipment;
    const cold = eq.filter((x) => COLD_KINDS.has(x.kind) || x.kind === "maintien_chaud");
    if (!eq.length)
      b.push({
        kind: "missing",
        text: "Aucun équipement enregistré (frigos, congélateurs, cellule…).",
        href: "/haccp/equipements",
        action: "Ajouter les équipements",
      });
    else {
      b.push({
        kind: "table",
        columns: ["Équipement", "Type", "Plage", "Surveillance", "Entretien"],
        rows: eq.map((x) => [
          x.location ? `${x.name} (${x.location})` : x.name,
          kindLabel(x.kind),
          x.tempTracked ? formatRange(x.tempMin, x.tempMax) : "-",
          x.tempTracked ? `${plural(x.readingsPerDay, "relevé")} par jour${x.sensor ? " + sonde connectée" : ""}` : "-",
          x.serviceEveryMonths
            ? `tous les ${x.serviceEveryMonths} mois${x.servicePartner ? `, ${x.servicePartner}` : ""}`
            : "non planifié",
        ]),
      });
      const noRange = cold.filter((x) => x.tempTracked && !x.tempMin && !x.tempMax);
      if (noRange.length)
        b.push({
          kind: "missing",
          text: `Plage de température non réglée : ${noRange.map((x) => x.name).join(", ")}.`,
          href: "/haccp/equipements",
          action: "Régler les plages",
        });
      const untracked = eq.filter((x) => COLD_KINDS.has(x.kind) && !x.tempTracked);
      if (untracked.length)
        b.push({
          kind: "verify",
          text: `Équipements froids sans relevé de température : ${untracked.map((x) => x.name).join(", ")}. Confirmer qu'ils ne contiennent pas de denrées périssables.`,
        });
    }
    b.push({
      kind: "verify",
      text: "Locaux : marche en avant (du sale vers le propre, du cru vers le cuit) ou séparation dans le temps avec nettoyage entre deux étapes ; lave-mains à commande non manuelle près des postes, avec savon et essuie-mains à usage unique.",
    });
    b.push({
      kind: "team",
      text: "Relevés de température : onglet « Relevés » de la tablette HACCP. Une valeur hors plage demande une action corrective tout de suite (déplacer les produits, appeler le réparateur).",
    });
    sections.push(section("equipements", "2.2", "Locaux, équipements et maintenance", b));
  }

  // 2.3 Nettoyage
  {
    const b: PmsBlock[] = [];
    const tasks = input.cleaning.flatMap((z) => z.tasks.map((t) => ({ ...t, zone: z.zone })));
    if (!tasks.length)
      b.push({
        kind: "missing",
        text: "Aucun plan de nettoyage (zones et postes) enregistré.",
        href: "/haccp/nettoyage",
        action: "Créer le plan de nettoyage",
      });
    else {
      b.push({
        kind: "table",
        columns: ["Zone", "Poste", "Fréquence", "Produit, méthode"],
        rows: tasks.map((t) => [t.zone, t.name, freqLabel(t.frequency), t.method ?? "Donnée manquante"]),
      });
      const noMethod = tasks.filter((t) => !t.method).length;
      if (noMethod)
        b.push({
          kind: "missing",
          text: `${plural(noMethod, "poste")} sans produit ni méthode (dosage, temps de contact, rinçage).`,
          href: "/haccp/nettoyage",
          action: "Préciser les méthodes",
        });
    }
    b.push({
      kind: "verify",
      text: "Produits de nettoyage et de désinfection adaptés au contact alimentaire, utilisés selon la fiche technique du fabricant (dosage, temps d'action, rinçage) ; fiches techniques et fiches de données de sécurité conservées sur place.",
    });
    b.push({
      kind: "team",
      text: "Chaque poste nettoyé se coche dans « Nettoyage » sur la tablette, avec une photo si besoin.",
    });
    sections.push(section("nettoyage", "2.3", "Nettoyage et désinfection", b));
  }

  // 2.4 Nuisibles
  {
    const b: PmsBlock[] = [];
    const c = input.pest;
    if (!c)
      b.push({
        kind: "missing",
        text: "Aucun contrat de lutte contre les nuisibles enregistré.",
        href: "/haccp/nuisibles",
        action: "Enregistrer le contrat",
      });
    else {
      b.push({
        kind: "table",
        columns: ["Prestataire", "Certibiocide", "Passages par an", "Fin du contrat"],
        rows: [
          [
            c.provider,
            c.certibiocide ?? "Donnée manquante",
            c.visitsPerYear ? String(c.visitsPerYear) : "Donnée manquante",
            c.endsOn ? fr(c.endsOn) : "-",
          ],
        ],
      });
      if (c.endsOn && c.endsOn < input.today)
        b.push({
          kind: "missing",
          text: `Contrat nuisibles terminé le ${fr(c.endsOn)}.`,
          href: "/haccp/nuisibles",
          action: "Mettre à jour le contrat",
        });
    }
    b.push({
      kind: "verify",
      text: "Ouvertures protégées (moustiquaires, bas de portes), denrées stockées fermées et hors sol, plan des pièges tenu à jour par le prestataire ; toute trace de nuisible est notée et le prestataire appelé.",
    });
    sections.push(section("nuisibles", "2.4", "Lutte contre les nuisibles", b));
  }

  // 2.5 Eau et déchets
  {
    const b: PmsBlock[] = [];
    const other = p?.waterSource === "autre";
    const w = waterSourceLabel(p?.waterSource);
    // « Autre (préciser) » sans précision ne dit rien au contrôleur (C01-180).
    if (!w || (other && !p?.waterNote))
      b.push({
        kind: "missing",
        text: other
          ? "Origine de l'eau : « Autre » choisi, sans dire laquelle."
          : "Origine de l'eau utilisée non renseignée.",
        href: "/haccp/pms#reglages",
        action: "Indiquer l'origine de l'eau",
      });
    else if (other) b.push({ kind: "text", text: `Eau : ${p!.waterNote}.` });
    else b.push({ kind: "text", text: `Eau : ${w}${p?.waterNote ? ` (${p.waterNote})` : ""}.` });
    if (p?.waterSource && p.waterSource !== "reseau_public")
      b.push({
        kind: "verify",
        text: "Eau d'une autre origine que le réseau public : faire vérifier par l'autorité sanitaire les analyses de potabilité à prévoir.",
      });
    if (!p?.wasteNote)
      b.push({
        kind: "missing",
        text: "Gestion des déchets (poubelles, collecte, huiles usagées) non décrite.",
        href: "/haccp/pms#reglages",
        action: "Décrire les déchets",
      });
    else b.push({ kind: "text", text: `Déchets : ${p.wasteNote}` });
    b.push({
      kind: "verify",
      text: "Poubelles à couvercle à commande non manuelle en cuisine, vidées dès qu'elles sont pleines et au moins à chaque fin de service ; local ou zone à déchets séparé des denrées.",
    });
    sections.push(section("eau-dechets", "2.5", "Eau et déchets", b));
  }

  // 2.6 Approvisionnement et réception
  {
    const b: PmsBlock[] = [];
    const noted = input.receptionSuppliers ?? [];
    if (!input.suppliers.length && !noted.length)
      b.push({
        kind: "missing",
        text: "Aucun fournisseur enregistré : il s'ajoute au premier contrôle à réception.",
        href: "/haccp/receptions",
        action: "Noter une réception",
      });
    if (input.suppliers.length)
      b.push({
        kind: "table",
        columns: ["Fournisseur", "Famille", "SIRET"],
        rows: input.suppliers.map((s) => [s.name, s.family ?? "-", s.siret ?? "Donnée manquante"]),
      });
    if (noted.length) b.push({ kind: "table", columns: [PMS_RECEPTION_SUPPLIERS], rows: noted.map((n) => [n]) });
    b.push({
      kind: "text",
      text: `Contrôle à réception, pour chaque livraison : bon de livraison, état des emballages, température des produits frais (${receptionMax("frais_global")} au plus ; viande hachée ${receptionMax("viande_hachee")} au plus, arrêté du 21 décembre 2009) et des surgelés (${receptionMax("surgele")} au plus). Un produit non conforme est refusé ou isolé, et le fournisseur prévenu.`,
    });
    b.push({
      kind: "team",
      text: "À chaque livraison : « Réceptions » sur la tablette, photo du bon de livraison, une température par catégorie, Conforme ou Non conforme.",
    });
    sections.push(section("approvisionnement", "2.6", "Approvisionnement et réception des marchandises", b));
  }

  // 3. Plan HACCP
  {
    const b: PmsBlock[] = [];
    const hasFryer = input.equipment.some((x) => x.kind === "friteuse");
    const hasHot = input.equipment.some((x) => x.kind === "maintien_chaud");
    b.push({
      kind: "verify",
      text: "Analyse des dangers type d'un restaurant, proposée par ALTAIR : la relire étape par étape et l'adapter à la carte et aux méthodes de l'établissement (guide de bonnes pratiques d'hygiène de la restauration comme référence).",
    });
    const rows: string[][] = [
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
    b.push({
      kind: "table",
      columns: ["Étape", "Danger", "Mesure de maîtrise", "Limite", "Surveillance (ALTAIR)", "Action corrective"],
      rows,
    });
    // HX-06 : diagramme de fabrication par famille de production et classement de chaque étape (arbre de décision).
    const fam = resolveFamilies(
      input.method?.families ?? null,
      deduceFamilies({
        equipmentKinds: input.equipment.map((x) => x.kind),
        coolingMethods: input.coolingMethods.length,
      }),
    );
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
    b.push({
      kind: "team",
      text: "Les limites sont rappelées à l'écran au moment de la saisie : une valeur hors limite ouvre une action corrective à remplir sur place.",
    });
    sections.push(section("plan-haccp", "3", "Analyse des dangers et points de maîtrise (plan HACCP)", b));
  }

  // 4. Traçabilité et durées de vie
  {
    const b: PmsBlock[] = [];
    b.push({
      kind: "text",
      text: "Traçabilité (règlement (CE) n° 178/2002, article 18) : l'établissement sait de quel fournisseur vient chaque produit. Les étiquettes des produits utilisés sont photographiées dans Traçabilité et les préparations portent une étiquette avec la date de fabrication et la date limite.",
    });
    const withDays = input.shelfLife.recipes.filter((r) => r.days !== null);
    const missingDays = input.shelfLife.recipes.length - withDays.length;
    if (withDays.length)
      b.push({
        kind: "table",
        columns: ["Préparation", "Conservation après fabrication", "Conditions"],
        rows: withDays.map((r) => [r.name, `J+${r.days}`, r.storageNote ?? "-"]),
      });
    // Une durée laissée vide est demandée à chaque étiquette (écran « Durées de conservation ») : elle ne bloque pas le
    // plan. Aucun nombre dans la phrase, sinon chaque nouvelle fiche ferait revalider (C01-179).
    if (!withDays.length || missingDays)
      b.push({
        kind: "verify",
        text: `${withDays.length ? "Les autres préparations n'ont pas de durée enregistrée" : "Aucune durée de conservation enregistrée"} : l'équipe la décide et l'écrit sur chaque étiquette DLC.`,
        href: "/haccp/etiquettes/conservation",
        action: "Régler les durées",
      });
    const opened = input.shelfLife.items.filter((i) => i.days !== null);
    if (opened.length)
      b.push({
        kind: "table",
        columns: ["Produit entamé", "Conservation après ouverture"],
        rows: opened.map((i) => [i.name, `J+${i.days}`]),
      });
    b.push({
      kind: "verify",
      text: "Durées de conservation fixées par l'établissement à partir de son expérience et des guides ; une durée longue (au-delà de 3 jours pour une préparation) se justifie par des analyses de laboratoire. Après ouverture, la date du fabricant prime si elle est plus courte.",
    });
    b.push({
      kind: "verify",
      text: "Produit non conforme ou rappelé : le retirer, l'isoler avec l'indication « Ne pas utiliser », noter l'action corrective, prévenir le fournisseur et suivre les consignes de rappel (site RappelConso).",
    });
    b.push({
      kind: "team",
      text: "Toute préparation qui va au froid porte son étiquette DLC (imprimée depuis « Étiquettes DLC »). Pas d'étiquette, pas de stockage.",
    });
    sections.push(section("tracabilite", "4", "Traçabilité, durées de vie et produits non conformes", b));
  }

  // 5. Enregistrements et vérification
  {
    const b: PmsBlock[] = [];
    b.push({
      kind: "text",
      text: "Enregistrements tenus dans ALTAIR : heure enregistrée par le serveur, auteur, aucune modification ni suppression (une erreur s'annule avec un motif et reste visible).",
    });
    b.push({
      kind: "table",
      columns: ["Enregistrement", "30 derniers jours", "Non conformes"],
      rows: [
        ...input.records.map((r) => [
          r.label,
          r.total ? r.total.toLocaleString("fr-FR") : "Donnée manquante",
          r.nonConform === null || !r.total ? "-" : r.nonConform.toLocaleString("fr-FR"),
        ]),
        [
          "Actions correctives",
          input.corrective.total.toLocaleString("fr-FR"),
          input.corrective.open ? `${input.corrective.open.toLocaleString("fr-FR")} à traiter` : "-",
        ],
      ],
    });
    if (input.corrective.open)
      b.push({
        kind: "todo",
        text: `${plural(input.corrective.open, "action corrective", "actions correctives")} encore à traiter.`,
        href: "/haccp/actions-correctives",
        action: "Traiter les actions",
      });
    if (input.checklists.length)
      b.push({
        kind: "table",
        columns: ["Liste de contrôle", "Moment", "Points", "Heure limite"],
        rows: input.checklists.map((c) => [
          c.name,
          c.moment ? (MOMENT[c.moment] ?? c.moment) : "quand on veut",
          String(c.items),
          c.dueBy ?? "-",
        ]),
      });
    if (input.lab?.endsOn && input.lab.endsOn < input.today)
      b.push({
        kind: "verify",
        text: `Contrat de prélèvements laboratoire (${input.lab.provider}) terminé le ${fr(input.lab.endsOn)} : le renouveler, ou décider que des analyses ne sont plus nécessaires pour vérifier le plan.`,
      });
    else if (input.lab)
      b.push({
        kind: "text",
        text: `Vérification par un laboratoire : ${input.lab.provider}${input.lab.visitsPerYear ? `, ${plural(input.lab.visitsPerYear, "passage")} par an` : ""}${input.lab.endsOn ? `, contrat jusqu'au ${fr(input.lab.endsOn)}` : ""}.`,
      });
    else
      b.push({
        kind: "verify",
        text: "Aucun contrat de prélèvements laboratoire enregistré : décider si des analyses (surfaces, plats) servent à vérifier le plan, notamment pour justifier des durées de conservation.",
      });
    b.push({
      kind: "verify",
      text: "Vérification du plan : le responsable relit ce plan au moins une fois par an, et à chaque changement de carte, d'équipement ou d'organisation, puis le valide à nouveau dans ALTAIR.",
    });
    sections.push(section("enregistrements", "5", "Enregistrements et vérification", b));
  }

  const todo = sections.flatMap((s) =>
    s.blocks
      .filter((x): x is Extract<PmsBlock, { kind: "missing" | "todo" }> => x.kind === "missing" || x.kind === "todo")
      .map((x) => ({ section: `${s.number}. ${s.title}`, text: x.text, href: x.href, action: x.action })),
  );
  const counts: Record<PmsStatus, number> = { renseigne: 0, a_valider: 0, manquant: 0 };
  for (const s of sections) counts[s.status] += 1;
  return { sections, todo, counts };
}
