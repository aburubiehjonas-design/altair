/** Plan de maîtrise sanitaire, première partie : l'établissement, l'équipe, les locaux et leur entretien. */
import { formatRange } from "./rules";
import {
  type PmsBlock,
  type PmsSection,
  type PmsInput,
  fr,
  yesNo,
  plural,
  freqLabel,
  kindLabel,
  COLD_KINDS,
  section,
} from "./pms-commun";

/** 1. Présentation. */
export function presentation(input: PmsInput): PmsSection {
  const e = input.establishment;
  const p = input.profile;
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
  return section("presentation", "1", "Présentation de l'établissement", b);
}

/** 2.1 Personnel. */
export function personnel(): PmsSection {
  return section("personnel", "2.1", "Hygiène et formation du personnel", [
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
  ]);
}

/** 2.2 Locaux et équipements. */
export function equipements(input: PmsInput): PmsSection {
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
  return section("equipements", "2.2", "Locaux, équipements et maintenance", b);
}

/** 2.3 Nettoyage. */
export function nettoyage(input: PmsInput): PmsSection {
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
  return section("nettoyage", "2.3", "Nettoyage et désinfection", b);
}

/** 2.4 Nuisibles. */
export function nuisibles(input: PmsInput): PmsSection {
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
  return section("nuisibles", "2.4", "Lutte contre les nuisibles", b);
}
