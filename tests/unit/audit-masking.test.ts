import { describe, expect, it } from "vitest";
import { maskPersonalData } from "@/lib/services/core/audit";

// TRA-004 : aucune donnée personnelle ne part en clair dans le journal (en ajout seul, conservé).
describe("masquage des données personnelles du journal", () => {
  const key = Buffer.alloc(32, 7);
  const before = {
    id: "e1",
    firstName: "Léa",
    birthDate: "1990-04-02",
    addressLine: "3 rue X",
    city: "Paris",
    email: "lea@x.fr",
    phone: "0600000000",
    bic: null,
    team: "Salle",
    contract: { hourlyRateGross: "12.00" },
  };
  it("salarié : identité et coordonnées masquées, champs métier gardés, empreinte stable", () => {
    const m = maskPersonalData("employee", before, key) as Record<string, string | null>;
    expect(m.birthDate).toMatch(/^\[masqué · [0-9a-f]{8}\]$/);
    expect([m.addressLine, m.city, m.email, m.phone].every((v) => v!.startsWith("[masqué"))).toBe(true);
    expect(m).toMatchObject({
      id: "e1",
      firstName: "Léa",
      team: "Salle",
      bic: null,
      contract: { hourlyRateGross: "12.00" },
    });
    expect(JSON.stringify(m)).not.toMatch(/1990|rue X|lea@x|0600/);
    // Même valeur = même empreinte (on voit qu'un champ a changé sans le lire) ; valeur différente = autre empreinte.
    expect((maskPersonalData("employee", before, key) as Record<string, string>).birthDate).toBe(m.birthDate);
    expect(
      (maskPersonalData("employee", { ...before, birthDate: "1990-04-03" }, key) as Record<string, string>).birthDate,
    ).not.toBe(m.birthDate);
  });
  it("compte : adresse et identifiant masqués, le reste lisible (C18-076)", () => {
    for (const objet of ["user", "membership"]) {
      const m = maskPersonalData(objet, { email: "lea@x.fr", username: "lea.b", role: "manager" }, key);
      expect(m).toEqual({
        email: expect.stringMatching(/^\[masqué/),
        username: expect.stringMatching(/^\[masqué/),
        role: "manager",
      });
    }
  });
  it("fournisseur : coordonnées professionnelles gardées ; champs toujours sensibles masqués partout, même imbriqués", () => {
    expect(maskPersonalData("supplier", { email: "pro@f.fr", city: "Rungis" }, key)).toEqual({
      email: "pro@f.fr",
      city: "Rungis",
    });
    expect(maskPersonalData("import", { rows: [{ birthDate: "2000-01-01" }] }, key)).toEqual({
      rows: [{ birthDate: expect.stringMatching(/^\[masqué/) }],
    });
    expect(maskPersonalData("employee", { birthDate: "1990-04-02" }, null)).toEqual({ birthDate: "[masqué]" });
  });
});
