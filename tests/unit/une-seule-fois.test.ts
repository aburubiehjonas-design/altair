import { describe, expect, it } from "vitest";
import { CLE_ENVOI, sansCoupure, signatureSaisie } from "@/lib/web/coupure-reseau";

// Le côté serveur est testé avec la base : tests/integration/envois-uniques.test.ts.
// Chantier 5, tour 7 : trois envois rapprochés créaient trois contacts ; un renvoi après coupure, un doublon.
type S = { status: string; message: string | null };
const IDLE: S = { status: "idle", message: null };
const saisie = (nom: string) => {
  const f = new FormData();
  f.set("name", nom);
  return f;
};

describe("une seule exécution par envoi", () => {
  it("le formulaire garde la même clé après une coupure et pour une saisie renvoyée aussitôt", async () => {
    const cles: string[] = [];
    let coupe = true;
    const action = sansCoupure(
      async (_s: S, f: FormData): Promise<S> => {
        cles.push(String(f.get(CLE_ENVOI)));
        if (coupe) throw new TypeError("Failed to fetch");
        return { status: "success", message: "ok" };
      },
      { uneFois: true },
    );
    expect((await action(IDLE, saisie("Plombier"))).message).toMatch(/Pas de connexion/);
    coupe = false;
    await action(IDLE, saisie("Plombier")); // nouvel essai après la coupure
    await action(IDLE, saisie("Plombier")); // deuxième toucher mis en file
    await action(IDLE, saisie("Électricien")); // autre saisie : autre clé
    expect(new Set(cles.slice(0, 3)).size).toBe(1);
    expect(cles[3]).not.toBe(cles[0]);
  });

  it("sans l'option, aucune clé n'est ajoutée", async () => {
    const f = saisie("x");
    await sansCoupure(async (s: S) => s)(IDLE, f);
    expect(f.has(CLE_ENVOI)).toBe(false);
    expect(signatureSaisie(f)).toBe("name=x");
  });
});
