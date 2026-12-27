import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { adresseEnLigne } from "@/lib/format/adresse";

describe("adresse sur une ligne (C07-154)", () => {
  it.each([
    [{ addressLine: "12 rue du Port", postalCode: "75011", city: "Paris" }, "12 rue du Port, 75011 Paris"],
    [{ addressLine: null, postalCode: "75011", city: "Paris" }, "75011 Paris"],
    [{ addressLine: "12 rue du Port", postalCode: null, city: null }, "12 rue du Port"],
    [{}, ""],
  ])("%o", (a, attendu) => expect(adresseEnLigne(a)).toBe(attendu));
});

it("fiche du restaurant : le SIRET, qui remplit le reste, passe avant le nom (C07-153)", () => {
  const t = readFileSync("src/app/(app)/administration/forms.tsx", "utf8");
  const f = t.slice(t.indexOf("export function EstablishmentEditForm"));
  expect(f.indexOf("<IdentityFields")).toBeGreaterThan(0);
  expect(f.indexOf("<IdentityFields")).toBeLessThan(f.indexOf('htmlFor="ee-name"'));
});
