/** Lecture du résultat d'un rapport de contrôle (audit 360°, C06-423). Phrases fictives, écrites comme dans les rapports. */
import { describe, expect, it } from "vitest";
import { isSafetyReport, resultText } from "@/lib/admin/safety";
import { readResult } from "@/lib/administratif/report-result";

describe("résultat écrit dans un rapport", () => {
  it.each([
    "Conclusion : installation non conforme",
    "Les conduits ne sont pas conformes à la norme.",
    "Avis défavorable de la commission",
    "L'installation électrique peut entraîner des risques d'incendie et d'explosion",
    "Appareil présentant un danger grave et immédiat",
    "Résultat : NON-CONFORME",
    "Observations : installation non conforme",
  ])("non conforme : %s", (t) => expect(readResult(t)).toBe("non_conforme"));

  it.each([
    "Vérification effectuée avec réserves",
    "3 observations relevées lors de la visite",
    "Anomalies constatées : bloc de secours hors service",
    "Liste des non-conformités à lever",
    "Deux extincteurs à remplacer",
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
    "Dernier rapport, réserves levées",
    "Anomalies relevées en mars toutes corrigées",
    "L'installation ne peut pas entraîner des risques d'incendie",
    "Facture du ramonage de la hotte, 180 euros",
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
