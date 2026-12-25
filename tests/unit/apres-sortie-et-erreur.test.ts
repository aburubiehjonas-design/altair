import { describe, expect, it } from "vitest";
import { firstToFix } from "@/components/ui/retaper";
import { signableFor } from "@/lib/services/team/signatures";

const secret = (value: string, required = false) => ({ value, required }) as HTMLInputElement;
const wrong = { id: "prenom" } as HTMLElement;

describe("formulaire refusé : où revient le curseur (C02-173)", () => {
  it("sur le premier champ signalé, même si un secret est à retaper", () => {
    const nir = secret("290022A00401119");
    expect(firstToFix([nir], [nir], [wrong])).toBe(wrong);
  });
  it("sinon sur le secret qui vient d'être vidé, jamais sur un secret facultatif resté vide", () => {
    const [vide, tape, obligatoire] = [secret(""), secret("FR76"), secret("", true)];
    expect(firstToFix([vide, tape], [tape], [])).toBe(tape);
    expect(firstToFix([vide, obligatoire], [], [])).toBe(obligatoire);
    expect(firstToFix([vide], [], [])).toBeNull();
  });
});

it("salarié sorti : le solde de tout compte et le relevé d'heures se signent encore, pas un contrat (C02-174)", () => {
  const after = ["solde_tout_compte", "releve_heures", "contrat", "avenant", "avertissement", "certificat"];
  expect(after.filter((k) => signableFor(k, true))).toEqual(["solde_tout_compte", "releve_heures"]);
  expect(signableFor("contrat", false)).toBe(true);
  expect(signableFor("certificat", false)).toBe(false);
});
