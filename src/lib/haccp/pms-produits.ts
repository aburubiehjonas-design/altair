/** Plan de maîtrise sanitaire, suite : eau et déchets, réception, traçabilité, enregistrements et vérification. */
import {
  type PmsBlock,
  type PmsSection,
  waterSourceLabel,
  type PmsInput,
  fr,
  PMS_RECEPTION_SUPPLIERS,
  plural,
  MOMENT,
  receptionMax,
  section,
} from "./pms-commun";

/** 2.5 Eau et déchets. */
export function eauDechets(input: PmsInput): PmsSection {
  const p = input.profile;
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
  return section("eau-dechets", "2.5", "Eau et déchets", b);
}

/** 2.6 Approvisionnement et réception. */
export function approvisionnement(input: PmsInput): PmsSection {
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
  return section("approvisionnement", "2.6", "Approvisionnement et réception des marchandises", b);
}

/** 4. Traçabilité et durées de vie. */
export function tracabilite(input: PmsInput): PmsSection {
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
  return section("tracabilite", "4", "Traçabilité, durées de vie et produits non conformes", b);
}

/** 5. Enregistrements et vérification. */
export function enregistrements(input: PmsInput): PmsSection {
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
  return section("enregistrements", "5", "Enregistrements et vérification", b);
}
