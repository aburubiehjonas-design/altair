import { expect, it } from "vitest";
import { ponctuation } from "@/lib/format/ponctuation";

it("un signe double ne passe jamais seul à la ligne (C18-054)", () => {
  expect(ponctuation("Compte : « Bistrot fictif » ?")).toBe("Compte\u00a0: «\u00a0Bistrot fictif\u00a0»\u00a0?");
  expect(ponctuation("De 8 h à 10 h, tous les jours.")).toBe("De 8 h à 10 h, tous les jours.");
});
