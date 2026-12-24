import { describe, expect, it } from "vitest";
import { explicationDe } from "@/lib/web/explication-au-doigt";

const cible = (o: { title?: string; texte?: string; geste?: boolean }) => {
  const e = {
    textContent: o.texte ?? "12",
    getAttribute: () => o.title ?? null,
    closest: (s: string): unknown => (s === "[title]" ? (o.title === undefined ? null : e) : o.geste ? e : null),
  };
  return e as unknown as Element;
};
const jamais = () => false;

describe("explications lisibles au doigt", () => {
  it("un mot expliqué au survol montre son explication", () => {
    expect(explicationDe(cible({ title: "Prix catalogue (aucune facture)" }), jamais)?.texte).toBe(
      "Prix catalogue (aucune facture)",
    );
  });
  it("un bouton ou un lien garde son geste, sans bulle", () => {
    expect(explicationDe(cible({ title: "Copier", geste: true }), jamais)).toBeNull();
  });
  it("rien à dire : pas de bulle", () => {
    expect(explicationDe(cible({}), jamais)).toBeNull();
    expect(explicationDe(cible({ title: " " }), jamais)).toBeNull();
  });
  it("le même texte que l'écran : seulement s'il est coupé", () => {
    const e = cible({ title: "Tomates grappe", texte: "Tomates grappe" });
    expect(explicationDe(e, jamais)).toBeNull();
    expect(explicationDe(e, () => true)?.texte).toBe("Tomates grappe");
  });
});
