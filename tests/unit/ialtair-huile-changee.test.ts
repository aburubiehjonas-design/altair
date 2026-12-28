import { describe, expect, it } from "vitest";
import { huileChangee } from "@/lib/ialtair/huile-changee";

describe("huile changée, écrite en action corrective (C01-497)", () => {
  it.each([
    "Huile changée",
    "huile du bac changée",
    "L'huile a été remplacée",
    "Changement d'huile effectué",
    "On a changé l'huile",
    "Huile changée tout de suite",
  ])("oui : %s", (a) => expect(huileChangee(a)).toBe(true));
  it.each([
    null,
    "Huile à changer",
    "Huile pas changée",
    "Huile changée demain",
    "Thermostat baissé",
    "Changer l'huile",
    // CA01-13 : prévu, ou fait avant le contrôle.
    "Changement d'huile",
    "Changement d'huile ce soir",
    "Changement d'huile à faire",
    "Je change l'huile après le service",
    "Huile neuve commandée",
    "Huile changée hier",
    "Huile changée lundi",
    "Huile bientôt changée",
    "Huile changée ?",
    "Huile à moitié changée",
    "Huile partiellement remplacée",
    "Huile changée en cas de besoin",
  ])("non : %s", (a) => expect(huileChangee(a)).toBe(false));
});
