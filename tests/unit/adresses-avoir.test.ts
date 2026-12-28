import { describe, expect, it } from "vitest";
import { creditMailboxes } from "@/lib/purchasing/order-mailboxes";

describe("Adresse d'une demande d'avoir (CMD-361)", () => {
  it("l'e-mail de la fiche d'abord, sinon la boîte « commandes »", () => {
    expect(creditMailboxes({ email: "Contact@fictif.example", orderEmail: "commandes@fictif.example" })).toEqual([
      "contact@fictif.example",
    ]);
    expect(creditMailboxes({ email: null, orderEmail: "commandes@fictif.example" })).toEqual([
      "commandes@fictif.example",
    ]);
    expect(creditMailboxes({ email: "", orderEmail: null })).toEqual([]);
  });
});
