import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import {
  cashGap,
  cashTotal,
  dutyFor,
  dutyLabel,
  isCashMethod,
  parseEuro,
  shiftSpan,
  tillBucket,
  tillRecap,
  tillTotal,
  tillsByWaiter,
  type DutyShift,
} from "@/lib/ops/service";

const s = (
  name: string,
  team: string,
  startTime: string,
  endTime: string,
  userId: string | null = null,
): DutyShift => ({ employeeId: name, userId, name, team, startTime, endTime, tag: null });
const day = [
  s("Léa", "Cuisine", "08:00", "15:00"),
  s("Marc", "Cuisine", "10:00", "23:00"),
  s("Nina", "Salle", "11:00", "15:00"),
  s("Omar", "Salle", "18:00", "00:30"),
  s("Paul", "Salle", "18:00", "23:30"),
  s("Léa", "Cuisine", "18:00", "22:00"),
];

describe("attribution depuis le planning", () => {
  it("un shift qui finit après minuit dure jusqu'au lendemain", () => {
    expect(shiftSpan({ startTime: "18:00", endTime: "00:30" })).toEqual({ start: 1080, end: 1470 });
  });
  it("ouverture : qui commence le plus tôt dans l'équipe ; fermeture : qui finit le plus tard", () => {
    expect(dutyFor(day, { moment: "ouverture", team: "Cuisine" }).map((x) => x.name)).toEqual(["Léa"]);
    expect(dutyFor(day, { moment: "fermeture", team: "Cuisine" }).map((x) => x.name)).toEqual(["Marc"]);
    expect(dutyFor(day, { moment: "fermeture", team: "salle" }).map((x) => x.name)).toEqual(["Omar"]);
    expect(dutyFor(day, { moment: "ouverture", team: null }).map((x) => x.name)).toEqual(["Léa"]);
  });
  it("service : toute l'équipe, ou seulement les présents à l'heure limite ; une personne n'apparaît qu'une fois", () => {
    expect(dutyFor(day, { moment: null, team: "Cuisine" }).map((x) => x.name)).toEqual(["Léa", "Marc"]);
    expect(dutyFor(day, { moment: "service", team: "Salle", dueTime: "12:00" }).map((x) => x.name)).toEqual(["Nina"]);
    expect(dutyFor(day, { moment: null, team: "Salle", dueTime: "16:30" }).map((x) => x.name)).toEqual([
      "Nina",
      "Omar",
      "Paul",
    ]);
  });
  it("personne au planning : liste vide, libellé explicite", () => {
    expect(dutyFor(day, { moment: "ouverture", team: "Bar" })).toEqual([]);
    expect(dutyLabel([], "Bar")).toBe("Bar : personne au planning");
    expect(dutyLabel([{ name: "Léa" }, { name: "Marc" }], null)).toBe("Léa, Marc");
  });
});

describe("comptage de caisse en décimal", () => {
  it("total exact sans flottant", () => {
    expect(cashTotal({ "50": 3, "20": 2, "0.10": 3, "0.20": 1, "0.01": 7 }).toFixed()).toBe("190.57");
    expect(cashTotal({}).toFixed()).toBe("0.00");
  });
  it("refuse une valeur inconnue ou un nombre invalide", () => {
    expect(() => cashTotal({ "3": 1 })).toThrow(/inconnue/);
    expect(() => cashTotal({ "10": -1 })).toThrow(/invalide/);
    expect(() => cashTotal({ "10": 1.5 })).toThrow(/invalide/);
  });
  it("montants à la française", () => {
    expect(parseEuro("150,5", "Fond")).toBe("150.50");
    expect(parseEuro(" 1 200 € ", "Fond")).toBe("1200.00");
    expect(parseEuro("", "Fond")).toBeNull();
    expect(() => parseEuro("12,345", "Fond")).toThrow(/invalide/);
    expect(() => parseEuro("-3", "Fond")).toThrow(/invalide/);
  });
  it("écart sans fond de caisse : inconnu sans espèces connues, jamais 0", () => {
    expect(cashGap(Money.of("250"), null)).toEqual({ expected: null, gap: null });
    const g = cashGap(Money.of("95.50"), Money.of("100"));
    expect([g.expected!.toFixed(), g.gap!.toFixed()]).toEqual(["100.00", "-4.50"]);
  });
  it("reconnaît les espèces dans les libellés de caisse", () => {
    expect(["Espèces", "ESPECES", "Cash", "liquide"].every(isCashMethod)).toBe(true);
    expect(["CB", "Carte bancaire", "Ticket restaurant"].some(isCashMethod)).toBe(false);
  });
});

describe("sorties d'espèces", () => {
  it("déduites de l'attendu ; sans ventes connues, l'attendu reste inconnu", () => {
    const g = cashGap(Money.of("50"), Money.of("100"), Money.of("45.50"));
    expect([g.expected!.toFixed(), g.gap!.toFixed()]).toEqual(["54.50", "-4.50"]);
    expect(cashGap(Money.of("200"), null, Money.of("10")).expected).toBeNull();
    expect(cashGap(Money.of("100"), Money.of("100")).gap!.toFixed()).toBe("0.00");
  });
});

describe("caisses des serveurs", () => {
  it("range les modes de paiement de la caisse dans groupe, CB, espèces, autres", () => {
    expect(["Carte bancaire", "CB", "Visa", "American Express", "TPE sans contact"].map(tillBucket)).toEqual([
      "cb",
      "cb",
      "cb",
      "cb",
      "cb",
    ]);
    expect(["Espèces", "cash", "Numéraire"].map(tillBucket)).toEqual(["especes", "especes", "especes"]);
    expect(["Groupe", "Paiement groupe"].map(tillBucket)).toEqual(["groupe", "groupe"]);
    expect(["Ticket restaurant", "", null].map(tillBucket)).toEqual(["autre", "autre", "autre"]);
  });
  it("additionne par serveur puis le total clôture caisse, en décimal exact", () => {
    const t = tillsByWaiter([
      { waiter: "Léa", method: "CB", amount: Money.of("0.10") },
      { waiter: "Léa", method: "CB", amount: Money.of("0.20") },
      { waiter: "Léa", method: "Espèces", amount: Money.of("12.50") },
      { waiter: "Omar", method: "Groupe", amount: Money.of("100") },
    ]);
    expect(tillTotal(t.get("Léa")!).toFixed()).toBe("12.80");
    expect(t.get("Léa")!.cb.toFixed()).toBe("0.30");
    const r = tillRecap([...t.values()]);
    expect([r.groupe.toFixed(), r.cb.toFixed(), r.especes.toFixed(), r.total.toFixed()]).toEqual([
      "100.00",
      "0.30",
      "12.50",
      "112.80",
    ]);
    expect(tillRecap([]).total.toFixed()).toBe("0.00");
  });
});
