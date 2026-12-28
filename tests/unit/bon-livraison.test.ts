import { expect, it } from "vitest";
import { bonLivraison } from "@/lib/haccp/bon-livraison";

it.each([
  ["4587", "BL 4587"],
  ["BL-4587", "BL-4587"],
  ["BL 77-120", "BL 77-120"],
  ["bl4587", "bl4587"],
  ["BLANC-12", "BL BLANC-12"],
])("numéro de bon de livraison %s (C01-483)", (tape, lu) => expect(bonLivraison(tape)).toBe(lu));
