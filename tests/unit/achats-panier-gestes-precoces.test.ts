import { describe, expect, it } from "vitest";
import { noteEarlyGesture, replayEarlyGestures, type EarlyGestures } from "@/lib/purchasing/cart-early-gestures";

// Panier Achats : un produit ajouté avant la fin du chargement du panier partagé ne doit pas être effacé par la réponse du serveur.
describe("gestes faits pendant le chargement du panier", () => {
  const server = [{ itemId: "a", supplierId: "s1", amount: "2" }];

  it("sans geste, le panier du serveur reste tel quel", () => {
    expect(replayEarlyGestures(server, new Map())).toBe(server);
  });

  it("un ajout fait pendant le chargement est gardé à côté des lignes du serveur", () => {
    const g: EarlyGestures = new Map();
    noteEarlyGesture(g, "b", "s2", "1");
    expect(replayEarlyGestures(server, g)).toEqual([...server, { itemId: "b", supplierId: "s2", amount: "1" }]);
  });

  it("le dernier geste sur un produit gagne, y compris sur la ligne du serveur", () => {
    const g: EarlyGestures = new Map();
    noteEarlyGesture(g, "a", "s1", "1");
    noteEarlyGesture(g, "a", "s3", "5");
    expect(replayEarlyGestures(server, g)).toEqual([{ itemId: "a", supplierId: "s3", amount: "5" }]);
  });

  it("une quantité mise à zéro pendant le chargement retire le produit", () => {
    const g: EarlyGestures = new Map();
    noteEarlyGesture(g, "a", "s1", "0");
    noteEarlyGesture(g, "c", "s1", "");
    expect(replayEarlyGestures(server, g)).toEqual([]);
  });
});
