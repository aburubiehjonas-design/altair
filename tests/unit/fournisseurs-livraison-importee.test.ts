import { expect, it } from "vitest";
import { parseDeliveryDays, parseLeadTime, suppliersFromTable } from "@/lib/imports/supplier-file";

it("C03-378 : jours de livraison, délai et heure limite d'un simple tableau", () => {
  const days: [string, number[] | null][] = [
    ["Lundi, jeudi", [1, 4]],
    ["lun-mer-ven", [1, 3, 5]],
    ["Mar. / Sam.", [2, 6]],
    ["du mardi au samedi", [2, 3, 4, 5, 6]],
    ["Lundi au vendredi", [1, 2, 3, 4, 5]],
    ["samedi au lundi", [1, 6, 7]],
    ["Tous les jours sauf dimanche", [1, 2, 3, 4, 5, 6]],
    ["les lundis et jeudis", [1, 4]],
    ["7j/7", [1, 2, 3, 4, 5, 6, 7]],
    ["2 fois par semaine", null],
    ["lundi matin", null],
    ["15 €", null],
  ];
  for (const [text, read] of days) expect(parseDeliveryDays(text), text).toEqual(read);
  const leads: [string, number | null][] = [
    ["J+1", 1],
    ["J + 2", 2],
    ["48h", 2],
    ["24 heures", 1],
    ["Jour même", 0],
    ["3 jours", 3],
    ["1", 1],
    ["30 jours", null],
    ["variable", null],
  ];
  for (const [text, read] of leads) expect(parseLeadTime(text), text).toBe(read);
});

it("C03-378 : ce qui n'est pas compris reste en note, rien d'écrit = rien", () => {
  const list = suppliersFromTable([
    ["Fournisseur", "Jours de livraison", "Délai", "Heure limite", "Remarque"],
    ["Maraîcher", "Lundi, jeudi", "J+1", "16h30", ""],
    ["Marée", "2 fois par semaine", "", "avant 11 h", "Sonner à l'arrière"],
    ["Boulanger", "Tous les jours", "Jour même", "", ""],
    ["Caviste", "", "-", "", ""],
  ]);
  expect(list.map((s) => s.delivery)).toEqual([
    { deliveryDays: [1, 4], leadTimeDays: 1, orderCutoff: "16:30", note: null },
    {
      deliveryDays: [],
      leadTimeDays: null,
      orderCutoff: "11:00",
      note: "Livraison : 2 fois par semaine · Sonner à l'arrière",
    },
    { deliveryDays: [], leadTimeDays: 0, orderCutoff: null, note: null },
    undefined,
  ]);
  const ticked = suppliersFromTable([
    ["Nom", "Lun", "Mar", "Mer"],
    ["Primeur", "x", "", "X"],
  ]);
  expect(ticked[0]!.delivery?.deliveryDays).toEqual([1, 3]);
});
