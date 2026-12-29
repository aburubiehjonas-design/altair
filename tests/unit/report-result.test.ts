/** Lecture du résultat d'un rapport de contrôle (audit 360°, C06-423). Phrases fictives, écrites comme dans les rapports. */
import { describe, expect, it } from "vitest";
import { isSafetyReport, resultText } from "@/lib/admin/safety";
import { readResult } from "@/lib/administratif/report-result";

describe("résultat écrit dans un rapport", () => {
  it.each([
    "Conclusion : installation non conforme",
    "Les conduits ne sont pas conformes à la norme.",
    "Avis défavorable de la commission",
    "Installation dangereuse, gaz coupé",
    "Le détecteur ne s’allume pas. Installation jugée dangereuse",
    "L'installation électrique peut entraîner des risques d'incendie et d'explosion",
    "Appareil présentant un danger grave et immédiat",
    "Résultat : NON-CONFORME",
    "Observations : installation non conforme",
    "Conforme ☐ Non conforme ☒",
    "☐ Conforme ☑ Non-conforme",
    "[ ] Conforme [x] Non conforme [ ] Sans objet",
    "☒ Non conforme ☐ Conforme",
    "Non conforme ☒ Conforme ☐",
    "L'appareil n'est pas conforme à la norme",
  ])("non conforme : %s", (t) => expect(readResult(t)).toBe("non_conforme"));

  it.each([
    "Vérification effectuée avec réserves",
    "3 observations relevées lors de la visite",
    "Anomalies constatées : bloc de secours hors service",
    "Liste des non-conformités à lever",
    "Deux extincteurs à remplacer",
    "Observation n° 1 : absence de liaison équipotentielle",
    "Extincteur n°4 : à réformer",
    "BAES hors service, à remplacer",
    "Fuite de gaz détectée",
    "Trappe d'accès manquante, conduit non accessible",
    "Anomalie : flexible de gaz périmé",
    "Réserves : remplacer la détente",
    "Certaines observations n'ont pas été levées",
    // Contre-audit des tours 225 à 228 (C06-433).
    "Le bloc de secours du couloir ne s'allume pas",
    "BAES de la réserve HS",
    "Le détecteur n'est pas fonctionnel",
    "Réserves non levées à ce jour",
    "Courroie du moteur usée, à changer",
    "Courroie usée à changer",
    "Joint de porte à remplacer",
    "Absence de plan d'évacuation",
    // Tours 238 à 242 (C06-442) : ce qui ressemble à « rien » ou à des heures reste un défaut.
    "Rien à signaler en salle, joint de porte à changer",
    "Extincteur n° 2 HS",
    "Friteuse HS 3 jours",
    "Hotte HS depuis 2 h",
    // C06-459 : les heures qui suivent ne cachent pas l'appareil en panne.
    "Hotte HS : 2 h d'intervention",
    "Congélateur HS : 3 h de travail",
    "Bloc de secours HS : 1 h",
    "Défaut d'isolement sur le circuit cuisine",
    "Anomalies relevées qui doivent être corrigées",
    "Réserves émises, non levées à ce jour",
    "Conforme / Non conforme. Observations à lever : porte coupe-feu bloquée",
    "Aucune anomalie constatée en salle. Cuisine : 2 anomalies à corriger",
  ])("avec réserves : %s", (t) => expect(readResult(t)).toBe("reserves"));

  it.each([
    "",
    "Installation conforme, sans réserve",
    "Aucune non-conformité relevée",
    "Aucune anomalie ni observation constatée",
    "Observations : néant",
    "Non-conformités : 0",
    "Absence d'anomalie constatée",
    "Résultat : conforme ☐ non conforme ☐",
    "C : conforme  NC : non conforme  SO : sans objet",
    "Sous réserve de l'accord du bailleur",
    "Pas de défaut constaté",
    "Conforme ☒ Non conforme ☐",
    "☑ Conforme ☐ Non-conforme",
    "☐ Non conforme ☒ Conforme",
    "Non conforme ☐ Conforme ☒",
    "En cas d'anomalie constatée, prévenir le mainteneur",
    "Toute anomalie relevée doit être signalée",
    "Aucun appareil hors service, pas de fuite détectée",
    "Mise hors service de l'installation avant le contrôle",
    "Extincteur cuisine : à réviser en 2030",
    "Anomalies : oui ☐ non ☐",
    "Dernier rapport, réserves levées",
    "Anomalies relevées en mars toutes corrigées",
    "L'installation ne peut pas entraîner des risques d'incendie",
    "Facture du ramonage de la hotte, 180 euros",
    "Si un bloc ne s'allume pas, prévenir le mainteneur",
    "Recherche de défaut d'isolement : effectuée",
    "Aucun défaut d'isolement",
    "Aucun appareil HS",
    "Rien à changer",
    "Rien à remplacer lors de cette visite",
    "Tarif HS : 45 €",
    "2 HS facturées",
    "Main d'œuvre HS : 2 h",
    "Main-d'œuvre HS 2 heures",
    "HS : 1,5 h",
    "Visite du 12 mars\nHS : 2 h\nInstallation conforme",
    "L'alarme ne se déclenche pas de façon intempestive",
    "Pièces à remplacer : néant",
    "Aucun joint à changer",
    "Filtre à changer tous les six mois",
    "Flexible à remplacer avant 2031",
    "Aucune situation dangereuse constatée",
    "Si l'installation est dangereuse, couper le gaz",
    "Stockage de matières dangereuses : sans objet",
    "HS : hors service, SO : sans objet",
  ])("rien de proposé : %s", (t) => expect(readResult(t)).toBeNull());
});

it("un résultat non noté se dit, il ne devient pas « aucune observation »", () => {
  expect(resultText({ result: null, observations: null, source: "document" })).toBe(
    "Résultat non noté, voir le rapport",
  );
  expect(resultText({ result: null, observations: "Joint usé", source: "saisie" })).toBe(
    "Résultat non noté. Joint usé",
  );
  expect(resultText({ result: "reserves", observations: "Bloc 3", source: "document" })).toBe("Avec réserves. Bloc 3");
});

it("seuls les rapports de sécurité demandent un résultat", () => {
  expect(isSafetyReport(["hotte"])).toBe(true);
  expect(isSafetyReport(["deratisation"])).toBe(false);
  expect(isSafetyReport([])).toBe(false);
});
