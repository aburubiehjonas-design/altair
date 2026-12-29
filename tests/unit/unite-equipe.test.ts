/** Équipe couverte par une unité de travail du document unique (audit 360°, C06-425). */
import { expect, it } from "vitest";
import { unitCovers } from "@/lib/services/compliance/duerp-changements";

it.each([
  ["Cuisine et plonge", "Plonge"],
  ["CUISINES", "Cuisine"],
  ["Cuisine", "Cuisine du soir"],
  ["Bar / comptoir", "Bars"],
  ["Plongeur", "Plonge"],
  ["Salle, terrasse", "Salle"],
  ["Livraison à vélo", "Livraison"],
  ["后厨房", "厨房"],
])("« %s » couvre « %s »", (unit, team) => expect(unitCovers(unit, team)).toBe(true));

it.each([
  ["Barbecue", "Bar"],
  ["Salle de pause", "Salle"],
  ["Salle du personnel", "Salle"],
  ["Bureau", "Bar"],
  ["Cuisine", "Livraison"],
  ["", "Bar"],
])("« %s » ne couvre pas « %s »", (unit, team) => expect(unitCovers(unit, team)).toBe(false));
