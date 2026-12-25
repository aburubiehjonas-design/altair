import { expect, it } from "vitest";
import { frPrice } from "@/lib/ui/quantity-input";
import { moreOrders, ordersShown } from "@/lib/purchasing/order-history";

it("affiche les commandes par quarante, sans jamais charger tout l'historique d'un coup (C03-216)", () => {
  expect([undefined, "80", "3", "-5", "1e9", ["80"], "9999999"].map(ordersShown)).toEqual([40, 80, 40, 40, 40, 40, 40]);
  expect([moreOrders(40, 107), moreOrders(80, 107), moreOrders(80, 81)]).toEqual([
    "Afficher les 40 suivantes",
    "Afficher les 27 suivantes",
    "Afficher la suivante",
  ]);
});

it("écrit un prix avec ses centimes dans les cases du bon de commande (C03-223)", () => {
  expect(["4.2", "5", "12.500000", "0.0125", "1.23456"].map(frPrice)).toEqual([
    "4,20",
    "5,00",
    "12,50",
    "0,0125",
    "1,2346",
  ]);
});
