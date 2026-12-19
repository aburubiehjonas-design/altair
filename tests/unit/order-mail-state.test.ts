import { describe, expect, it } from "vitest";
import { needsTransmission, orderMailState, type OutboxRow } from "@/lib/purchasing/order-mail-state";

// AC-01 / AC-02 (audit Achats du 18/12/2026, v0.587) : ce que le fournisseur a vraiment reçu.
const sent = { status: "sent", number: "BC-2026-0001", emailedTo: null, emailedAt: null };
const row = (p: Partial<OutboxRow>): OutboxRow => ({
  status: "en_attente",
  toEmail: "commandes@primeur.example",
  sentAt: null,
  attempts: 0,
  lastError: null,
  nextAttemptAt: null,
  ...p,
});

describe("orderMailState", () => {
  it("brouillon ou sans numéro : rien à dire", () => {
    expect(orderMailState({ ...sent, status: "draft" }, [])).toBeNull();
    expect(orderMailState({ ...sent, number: null }, [])).toBeNull();
  });

  it("validée sans aucun e-mail : à transmettre, jusqu'à la confirmation du fournisseur", () => {
    const s = orderMailState(sent, []);
    expect(s?.kind).toBe("a_transmettre");
    expect(needsTransmission(s)).toBe(true);
    expect(orderMailState({ ...sent, status: "confirmed" }, [])).toBeNull();
  });

  it("en file : en cours, avec la prochaine tentative et l'erreur après un échec", () => {
    const next = new Date("2026-12-18T16:00:00Z");
    const s = orderMailState(sent, [row({ attempts: 1, lastError: "quota", nextAttemptAt: next })]);
    expect(s).toMatchObject({ kind: "en_cours", error: "quota", next });
    expect(needsTransmission(s)).toBe(false);
  });

  it("une adresse partie suffit : parti, avec l'heure", () => {
    const at = new Date("2026-12-18T15:00:00Z");
    const s = orderMailState(sent, [
      row({ status: "echec", toEmail: "a@x.example" }),
      row({ status: "envoye", toEmail: "b@x.example", sentAt: at }),
    ]);
    expect(s).toMatchObject({ kind: "parti", to: "b@x.example", at });
  });

  it("tous les essais échoués : non parti tant que le fournisseur n'a pas confirmé", () => {
    const rows = [row({ status: "echec", lastError: "550 refusé" })];
    expect(orderMailState(sent, rows)).toMatchObject({ kind: "echec", error: "550 refusé" });
    expect(needsTransmission(orderMailState(sent, rows))).toBe(true);
    expect(orderMailState({ ...sent, status: "received" }, rows)).toBeNull();
  });

  it("commandes d'avant le suivi : l'adresse enregistrée vaut « parti »", () => {
    expect(orderMailState({ ...sent, emailedTo: "old@x.example" }, null)?.kind).toBe("parti");
  });
});
