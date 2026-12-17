import { describe, expect, it } from "vitest";
import {
  availability,
  matchMenus,
  perPersonTtc,
  quoteLinesFor,
  suggestedDates,
  type MenuLike,
} from "@/lib/set-menus/rules";

const menu = (o: Partial<MenuLike>): MenuLike => ({
  id: o.name ?? "m",
  name: "Menu",
  category: "groupe",
  occasion: null,
  lines: [{ label: "Menu", description: null, unitPriceTtc: "40.00", vatRate: "10" }],
  minGuests: null,
  maxGuests: null,
  availableFrom: null,
  availableTo: null,
  active: true,
  ...o,
});

describe("menus prédéfinis : règles", () => {
  it("dates proposées pour une occasion : la prochaine à partir d'aujourd'hui", () => {
    expect(suggestedDates("noel", "2026-11-30")).toEqual({ from: "2026-12-24", to: "2026-12-25" });
    expect(suggestedDates("noel", "2026-12-26")).toEqual({ from: "2027-12-24", to: "2027-12-25" });
    expect(suggestedDates("saint_valentin", "2026-11-30")).toEqual({ from: "2027-02-14", to: "2027-02-14" });
    expect(suggestedDates("paques", "2026-11-30")).toBeNull();
  });

  it("disponibilité selon les dates et l'activation", () => {
    expect(availability({ active: true, availableFrom: null, availableTo: null }, "2026-11-30")).toBe("permanent");
    expect(availability({ active: true, availableFrom: "2026-12-24", availableTo: "2026-12-25" }, "2026-11-30")).toBe(
      "a_venir",
    );
    expect(availability({ active: true, availableFrom: "2026-12-24", availableTo: "2026-12-25" }, "2026-12-25")).toBe(
      "en_cours",
    );
    expect(availability({ active: true, availableFrom: "2026-12-24", availableTo: "2026-12-25" }, "2026-12-26")).toBe(
      "termine",
    );
    expect(availability({ active: false, availableFrom: null, availableTo: null }, "2026-11-30")).toBe("inactif");
  });

  it("prix par personne exact (somme des lignes, sans flottant)", () => {
    expect(
      perPersonTtc([
        { label: "a", description: null, unitPriceTtc: "0.10", vatRate: "10" },
        { label: "b", description: null, unitPriceTtc: "0.20", vatRate: "20" },
      ]).toFixed(),
    ).toBe("0.30");
  });

  it("correspondance : date, convives, budget ; l'événement du jour passe devant", () => {
    const menus = [
      menu({ name: "Séminaire", minGuests: 10, maxGuests: 60 }),
      menu({ name: "Prestige", lines: [{ label: "Menu", description: null, unitPriceTtc: "90.00", vatRate: "10" }] }),
      menu({
        name: "Noël",
        category: "evenement",
        occasion: "noel",
        availableFrom: "2026-12-24",
        availableTo: "2026-12-25",
        lines: [{ label: "Menu", description: null, unitPriceTtc: "65.00", vatRate: "10" }],
      }),
      menu({ name: "Petit groupe", maxGuests: 12 }),
      menu({ name: "Midi", category: "carte" }),
    ];
    const r = matchMenus(menus, { eventDate: "2026-12-24", guests: 30, budgetTtc: "1500" }, "2026-11-30");
    expect(r.map((x) => x.menu.name)).toEqual(["Noël", "Séminaire", "Prestige"]);
    expect(r[0]!.withinBudget).toBe(false);
    expect(r[1]).toMatchObject({ withinBudget: true });
    expect(r[1]!.total!.toFixed()).toBe("1200.00");
    expect(r[1]!.reasons).toContain("dans le budget annoncé");
    // Hors période de Noël, le menu d'événement disparaît ; sans menu de groupe, la carte prend le relais.
    expect(
      matchMenus(menus, { eventDate: "2027-01-10", guests: 30, budgetTtc: null }, "2026-11-30").map((x) => x.menu.name),
    ).not.toContain("Noël");
    expect(
      matchMenus([menus[4]!], { eventDate: null, guests: 4, budgetTtc: null }, "2026-11-30").map((x) => x.menu.name),
    ).toEqual(["Midi"]);
  });

  it("lignes de devis : une par ligne du menu, quantité = convives", () => {
    const lines = quoteLinesFor(
      {
        name: "Menu Noël",
        lines: [
          { label: "Menu 4 plats", description: "Foie gras", unitPriceTtc: "65.00", vatRate: "10" },
          { label: "Accord vins", description: null, unitPriceTtc: "25.50", vatRate: "20" },
        ],
      },
      30,
      "Soirée du 24",
    );
    expect(lines).toEqual([
      {
        label: "Menu Noël : Menu 4 plats",
        description: "Soirée du 24\nFoie gras",
        quantity: "30",
        unitPriceTtc: "65,00",
        vatRate: "10",
      },
      { label: "Accord vins", description: "", quantity: "30", unitPriceTtc: "25,50", vatRate: "20" },
    ]);
  });
});
