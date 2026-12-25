import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Audit 360°, chantier 11, tour 49 (C11-090) : la réponse d'un formulaire écrite en petit à côté du bouton (« Enregistré »,
 * « Ajouté », un refus) se voyait sans être dite par un lecteur d'écran. Elle porte un rôle, ou son cadre l'annonce.
 */
const fichiers = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? fichiers(join(d, e.name)) : e.name.endsWith(".tsx") ? [join(d, e.name)] : [],
  );

/** Réponses d'un état de formulaire (`s.message`…) affichées dans une balise simple, sans annonce. */
function muettes(src: string): string[] {
  return [...src.matchAll(/<(?:span|p)\b((?:[^>]|=>)*)>\s*\{(?:s|st|ds|ps|done)\.message\}\s*</g)]
    .filter((m) => {
      const avant = src.slice(Math.max(0, m.index - 500), m.index);
      return !/role=|aria-live/.test(m[1] ?? "") && !/aria-live|role="(?:status|alert)"/.test(avant);
    })
    .map((m) => `ligne ${src.slice(0, m.index).split("\n").length}`);
}

describe("réponse d'un formulaire annoncée", () => {
  it("aucune réponse muette dans l'application", () => {
    const oublis = fichiers("src").flatMap((f) => muettes(readFileSync(f, "utf8")).map((l) => `${f}, ${l}`));
    expect(oublis).toEqual([]);
  });

  it("reconnaît une réponse muette", () => {
    expect(muettes('<p className="text-xs">{s.message}</p>')).toHaveLength(1);
    expect(muettes('<p role="status" className="text-xs">{s.message}</p>')).toEqual([]);
    expect(muettes('<div aria-live="polite"><p className="text-xs">{s.message}</p></div>')).toEqual([]);
  });
  it("un succès est annoncé comme un refus", () => {
    const silences = fichiers("src").filter((f) =>
      /role=\{\w+\.status === "error" \? "alert" : undefined\}/.test(readFileSync(f, "utf8")),
    );
    expect(silences).toEqual([]);
  });
});
