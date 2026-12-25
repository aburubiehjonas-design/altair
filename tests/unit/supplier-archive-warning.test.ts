import { describe, expect, it } from "vitest";
import { supplierArchiveWarning } from "@/lib/purchasing/supplier-archive-warning";

const rien = { pending: 0, drafts: 0, recurring: 0, onlyHere: 0 };

describe("question avant d'archiver un fournisseur", () => {
  it("rien en cours : aucune question", () => expect(supplierArchiveWarning("Metro", rien)).toBeNull());
  it("un seul fait, au singulier", () =>
    expect(supplierArchiveWarning("Metro", { ...rien, pending: 1 })).toBe(
      "Archiver « Metro » ? Il a encore 1 commande attendue (elle pourra encore être reçue). Vous pourrez le réactiver à tout moment.",
    ));
  it("tout à la fois, au pluriel", () =>
    expect(supplierArchiveWarning("Metro", { pending: 2, drafts: 3, recurring: 2, onlyHere: 40 })).toBe(
      "Archiver « Metro » ? Il a encore 2 commandes attendues (elles pourront encore être reçues), 3 brouillons qui ne pourront plus partir, 2 commandes récurrentes qui ne seront plus préparées et 40 produits que lui seul propose et que vous ne pourrez plus commander. Vous pourrez le réactiver à tout moment.",
    ));
});
