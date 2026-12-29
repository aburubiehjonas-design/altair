import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { MY_NOTICES, NOTICES } from "@/lib/help/avis-recus";
import { CATEGORIES } from "@/lib/notify/catalog";

const GERANT = guidesFor({ can: () => true, open: () => true });
const gerant = (q: string) => searchHelp(q, GERANT);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : [],
  );

/** Sans explication à donner : l'équipe ALTAIR seule les reçoit, ou le titre dit déjà tout. */
const SANS_FICHE = [
  /^feedback_/,
  /^client_/,
  /^incident_site$/,
  // Double authentification et codes de secours : réservés à l'équipe ALTAIR.
  /^compte_code/,
  /^compte_secours_utilise$/,
  // Offre payante masquée (switch.ts).
  /^mandat_signe$/,
  // Le titre est la situation elle-même, choisie par le gérant dans sa règle.
  /^automatisation(_a_valider)?$/,
];

/** Titre écrit dans un autre fichier que celui qui envoie la notification. */
const TITRE_AILLEURS: Record<string, string> = {
  resume_achats: "src/lib/purchasing/establishment-ranking.ts",
  resume_haccp: "src/lib/haccp/weekly.ts",
  groupe_club: "src/lib/groups/club.ts",
  presence_a_corriger: "src/lib/seo/presence.ts",
  document_echeance: "src/lib/administratif/echeances.ts",
  echeance_rh: "src/lib/team/rh-deadlines.ts",
  tresorerie_alerte: "src/lib/finance/treasury-reminders.ts",
};

describe("tour 226 : toutes les notifications sont expliquées", () => {
  it("chaque sorte de notification vient d'un fichier que l'aide connaît", () => {
    const known = new Set(NOTICES.map((n) => n.from));
    const sources = files("src/lib")
      .filter((f) => !/\/(help|notify|db)\//.test(f) && !/notification-settle|notification-envois/.test(f))
      .map((f) => [f, readFileSync(f, "utf8")] as const);
    const kinds = CATEGORIES.flatMap((t): readonly string[] => t.kinds ?? []).filter(
      (k) => !SANS_FICHE.some((r) => r.test(k)),
    );
    const missing = kinds.filter((k) => {
      const from = sources.filter(([, code]) => code.includes(`"${k}"`)).map(([f]) => f);
      return from.length > 0 && !known.has(TITRE_AILLEURS[k] ?? "") && !from.some((f) => known.has(f));
    });
    expect(kinds.length).toBeGreaterThan(80);
    expect(missing).toEqual([]);
  });

  it.each([
    ["Appareil arrêté : tablette cuisine", "Appareil arrêté", "remettre-un-appareil-en-service"],
    ["notification demande d'acompte de Paul", "Un salarié demande un acompte", "traiter-un-acompte"],
    ["Pennylane : les données ne sont plus lues", "Pennylane : les données ne sont plus lues", "reparer-une-connexion"],
    ["DPAE refusée par l'URSSAF : Léa", "DPAE refusée par l'URSSAF", "envoyer-la-dpae"],
    ["j'ai reçu publication peut-être parue", "Publication peut-être parue", "relancer-une-publication"],
    ["Avis sensible (hygiène) : Chez Paul", "Avis sensible", "repondre-a-un-avis"],
  ])("gérant : « %s »", (q, label, guide) => {
    const hits = gerant(q);
    expect(hits.states?.label).toBe(label);
    expect(hits.guides[0]?.slug).toBe(guide);
  });

  it.each([
    ["Heures du 12/12 validées sous vos pointages", "Heures validées sous vos pointages"],
    ["Absence constatée par votre responsable le 12/12", "Absence constatée par votre responsable"],
    ["Planning modifié : semaine du 14/12", "Planning modifié"],
    ["notification demande d'absence refusée", "Demande d'absence refusée"],
    ["j'ai reçu versement de l'acompte annulé", "Versement de l'acompte annulé"],
    ["Votre accès à ALTAIR se ferme après le 31/12", "Votre accès à ALTAIR se ferme"],
  ])("salarié : « %s »", (q, label) => {
    expect(salarie(q).states?.label).toBe(label);
  });

  it("chaque salarié trouve la suite dans son espace", () => {
    const sure = MY_NOTICES.filter((n) => n.guide && !SALARIE_GUIDES.some((g) => g.slug === n.guide));
    expect(sure).toEqual([]);
  });
});

describe("tour 227 : les nouveautés récentes sont dans l'aide", () => {
  it.each([
    ["la tablette s'est arrêtée comment la remettre en service", "remettre-un-appareil-en-service"],
    ["exporter les non conformes en excel", "retrouver-danciens-releves"],
    ["remettre une société dans l'annuaire", "retirer-un-contact-de-lannuaire"],
    ["une newsletter validée le soir part quand", "envoyer-une-newsletter"],
    ["altair ne répond plus pendant un relevé est ce perdu", "travailler-sans-wifi"],
    ["risque sans responsable", "ajouter-un-risque-au-duerp"],
    ["heures complémentaires d'un salarié", "envoyer-la-paie-a-la-comptable"],
  ])("gérant : « %s »", (q, guide) => {
    expect(gerant(q).guides[0]?.slug).toBe(guide);
  });

  it.each([
    ["le salarié est prévenu si je change son horaire aujourd'hui", /3 minutes/],
    ["l'équipe est prévenue si je change une semaine finie", /sans sonnerie/],
    ["service de nuit qui finit à 6h", /le soir où il commence/],
    ["modifier une facture électronique", /refaites plutôt la facture/],
  ])("gérant : « %s » a sa réponse", (q, text) => {
    expect(gerant(q).missing).toMatch(text);
  });

  it.each([
    ["mon responsable a validé moins d'heures", /un départ oublié ou une pause/],
    ["pourquoi mes heures ont été réduites", /un départ oublié ou une pause/],
    ["on a noté que j'étais absent alors que j'étais là", /ne sont pas comptées/],
    ["la borne me demande de partir alors que j'arrive", /Touchez « Arrivée »/],
    ["mes horaires de demain ont changé", /derniers horaires publiés/],
    ["le versement a été annulé", /reste accepté/],
  ])("salarié : « %s »", (q, text) => {
    expect(salarie(q).missing).toMatch(text);
  });

  it.each([
    ["je veux moins d'heures", /avenant/],
    ["demander une récupération", null],
    ["j'ai oublié de pointer mon départ à midi", /Dire mon heure de départ/],
  ])("« %s » garde sa réponse", (q, text) => {
    if (text) expect(salarie(q).missing).toMatch(text);
    else expect(salarie(q).guides[0]?.slug).toBe("demander-une-absence");
  });
});

describe("CA17-21 : une phrase de tous les jours n'est pas une notification", () => {
  it.each([
    "combien de couverts on a fait la semaine dernière",
    "quel chiffre on a fait la semaine dernière",
    "qui a fait la semaine dernière le ménage",
    "une visite médicale de reprise se passe où",
    "pourquoi mon yaourt expire le jour même",
    "j'ai pas reçu la réservation en ligne",
    "pourquoi la livraison attendue le mardi n'arrive jamais",
  ])("gérant : « %s »", (q) => {
    expect(gerant(q).states).toBeUndefined();
  });

  it("« les heures que j'ai fait la semaine dernière » mène aux heures", () => {
    const hits = salarie("les heures que j'ai fait la semaine dernière");
    expect(hits.states).toBeUndefined();
    expect(hits.guides[0]?.slug).toBe("voir-mes-heures");
  });

  it("le résumé HACCP recopié garde son explication", () => {
    expect(gerant("HACCP : 82 % fait la semaine dernière").states?.label).toBe("Résumé HACCP du lundi");
  });

  it.each([
    ["je change le shift d'hier, il reçoit une alerte ?", /sans sonnerie/],
    ["est-ce que mon équipe voit que j'ai modifié le service de ce soir", /3 minutes/],
  ])("gérant : « %s » a sa réponse", (q, text) => {
    expect(gerant(q).missing).toMatch(text);
  });

  it("« alerte votre iban a été modifié » rassure ou alerte", () => {
    expect(salarie("alerte votre iban a été modifié").missing).toMatch(/avant la prochaine paie/);
  });
});
