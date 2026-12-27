import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReceptionLists, type ReceptionView } from "@/app/(app)/achats/receptions/reception-lists";

const mark = (state: ReceptionView["state"]) => {
  const o: ReceptionView = {
    id: "1",
    number: "BC-1",
    supplierId: "s",
    supplierName: "Fournisseur fictif",
    establishmentName: "Bistrot",
    lines: 1,
    state,
    confirmed: false,
    emailed: false,
    logo: null,
    total: "10,00 €",
    unpriced: "",
    chip: "",
    ordered: "",
    planned: "",
  };
  const html = renderToStaticMarkup(
    createElement(ReceptionLists, { days: [{ day: "2026-12-25", label: "Jour", orders: [o] }], multi: false }),
  );
  return html
    .match(/<span class="([^"]*)" data-reception-mark[^>]*><svg[^>]*class="([^"]*)"/)!
    .slice(1)
    .join(" ");
};

describe("Réceptions : le rond du fournisseur dit l'état (C03-193)", () => {
  it("reçue : coche verte, jamais le camion d'une livraison attendue", () => {
    expect(mark("recue")).toMatch(/bg-success.*lucide-check/);
  });
  it("attendue : camion, rouge en retard, orange aujourd'hui", () => {
    expect(mark("en_retard")).toMatch(/bg-danger.*lucide-truck/);
    expect(mark("aujourdhui")).toMatch(/bg-warning.*lucide-truck/);
    expect(mark("a_venir")).toMatch(/bg-accent.*lucide-truck/);
  });
});
