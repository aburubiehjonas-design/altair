import { expect, it } from "vitest";
import { saysAllergy } from "@/lib/reservations/allergie-ecrite";

it("allergie écrite par le client dans son message (C04-314)", () => {
  for (const t of [
    "Allergie aux noix",
    "ma fille est ALLERGIQUE à l'œuf",
    "Intolérant au lactose",
    "Un cœliaque à table",
    "menu sans gluten svp",
    "Sans fruits à coque",
    "gluten-free please",
    "Severe nut allergy",
    "Pas d'allergie pour moi, mais mon mari est allergique au poisson",
  ])
    expect(saysAllergy(t), t).toBe(true);
  for (const t of [
    null,
    "",
    "Table près de la fenêtre",
    "Aucune allergie",
    "Pas d’allergies",
    "No allergies",
    "Sans alcool",
    "Chaise haute, anniversaire",
  ])
    expect(saysAllergy(t), String(t)).toBe(false);
});
