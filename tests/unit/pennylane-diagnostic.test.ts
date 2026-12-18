import { describe, expect, it } from "vitest";
import {
  CHECKS,
  READ_SCOPES,
  evaluate,
  failure,
  firstItem,
  parseDiagnostic,
  summarize,
} from "@/lib/pennylane/diagnostic";

const def = (code: string) => CHECKS.find((c) => c.code === code)!;

describe("vérification de Pennylane, règles (Finance lot 0)", () => {
  it("droits à cocher : lecture seule uniquement, sans doublon", () => {
    expect(READ_SCOPES.every((s) => s.endsWith(":readonly"))).toBe(true);
    expect(new Set(READ_SCOPES).size).toBe(READ_SCOPES.length);
    expect(READ_SCOPES).toEqual(
      expect.arrayContaining([
        "supplier_invoices:readonly",
        "transactions:readonly",
        "bank_accounts:readonly",
        "trial_balance:readonly",
      ]),
    );
  });

  it("une pièce complète est reçue, une pièce à moitié est incomplète, rien = rien à lire", () => {
    expect(evaluate(def("bank_accounts"), { id: 1, name: "C", balance: "1" }).status).toBe("ok");
    const p = evaluate(def("bank_accounts"), { id: 1, name: "C" });
    expect(p).toMatchObject({ status: "partial", missing: ["balance"] });
    expect(evaluate(def("bank_accounts"), { id: 1 }).status).toBe("error");
    expect(evaluate(def("bank_accounts"), null).status).toBe("empty");
    // Champ présent mais vide : le champ existe, il est compté.
    expect(evaluate(def("invoice_pdf"), { public_file_url: null }).status).toBe("ok");
  });

  it("quantités absentes des lignes : ALTAIR lira le PDF", () => {
    expect(evaluate(def("line_quantities"), { label: "x", currency_amount_before_tax: "1" })).toMatchObject({
      status: "partial",
    });
    expect(evaluate(def("line_quantities"), { quantity: "2", raw_currency_unit_price: "1.5" }).status).toBe("ok");
  });

  it("un refus 403 dit quel droit cocher ; seules les clés des champs sont gardées", () => {
    expect(failure(def("trial_balance"), 403, "x").detail).toContain("« Balance générale »");
    expect(failure(def("me"), 500, "Pennylane ne répond pas").status).toBe("error");
    expect(evaluate(def("transactions"), { date: "d", label: "SECRET", amount: "1" }).fields).toEqual([
      "amount",
      "date",
      "label",
    ]);
  });

  it("première pièce d'une liste ou objet seul ; bilan ; lecture tolérante", () => {
    expect(firstItem({ items: [null, { id: 2 }] })).toEqual({ id: 2 });
    expect(firstItem({ items: [] })).toBeNull();
    expect(firstItem({ company: {} })).toEqual({ company: {} });
    const d = {
      at: "2026-12-14T10:00:00Z",
      checks: [
        { code: "supplier_invoices", status: "denied" as const, detail: "", missing: [], fields: [] },
        { code: "me", status: "ok" as const, detail: "", missing: [], fields: [] },
      ],
    };
    expect(summarize(d)).toEqual({ ok: 1, total: 2, blocking: true });
    expect(parseDiagnostic(d)?.checks).toHaveLength(2);
    expect(parseDiagnostic({ at: 1 })).toBeNull();
  });
});

describe("guide du jeton en français", () => {
  it("couvre chaque droit lu par ALTAIR ; lecture seule par défaut, écriture en option (FI-11)", async () => {
    const { TOKEN_GUIDE_FR, TOKEN_SCOPES, SCOPE_LABELS_FR, scopeHintFr } = await import("@/lib/pennylane/diagnostic");
    const all = [...TOKEN_GUIDE_FR.checkboxes, ...TOKEN_GUIDE_FR.readOnly, ...TOKEN_GUIDE_FR.readWrite] as string[];
    expect(TOKEN_SCOPES.every((x) => all.includes(SCOPE_LABELS_FR[x]!))).toBe(true);
    expect(TOKEN_GUIDE_FR.readWrite).toContain("Factures fournisseurs");
    expect(scopeHintFr("customer_invoices:readonly")).toBe("« Factures client » (Lecture seule)");
    expect(scopeHintFr("suppliers:readonly")).toBe("« Fournisseurs » (Lecture seule)");
    expect(scopeHintFr("supplier_invoices:all")).toBe("« Factures fournisseurs » (Lecture et écriture)");
  });
});
