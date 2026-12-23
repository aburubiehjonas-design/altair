import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLE_ENVOI, sansCoupure, signatureSaisie } from "@/lib/web/coupure-reseau";
import { oublierEnvois, uneSeuleFois } from "@/lib/web/une-seule-fois";

vi.mock("server-only", () => ({}));

// Chantier 5, tour 7 : trois envois rapprochés créaient trois contacts ; un renvoi après coupure, un doublon.
type S = { status: string; message: string | null };
const IDLE: S = { status: "idle", message: null };
const saisie = (nom: string) => {
  const f = new FormData();
  f.set("name", nom);
  return f;
};

describe("une seule exécution par envoi", () => {
  beforeEach(() => oublierEnvois());

  it("le serveur n'exécute qu'une fois la même clé, même en parallèle", async () => {
    const run = vi.fn(async () => ({ status: "success", message: "Contact ajouté." }));
    const f = saisie("Plombier");
    f.set(CLE_ENVOI, crypto.randomUUID());
    const r = await Promise.all([uneSeuleFois(f, "u1", run), uneSeuleFois(f, "u1", run), uneSeuleFois(f, "u1", run)]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(r.every((x) => x.message === "Contact ajouté.")).toBe(true);
    // Un autre compte avec la même clé n'hérite pas du résultat.
    await uneSeuleFois(f, "u2", run);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("sans clé ou avec une clé invalide, l'action s'exécute normalement ; une panne laisse réessayer", async () => {
    const run = vi.fn(async () => 1);
    await uneSeuleFois(saisie("a"), "u1", run);
    const g = saisie("a");
    g.set(CLE_ENVOI, "pas-une-cle");
    await uneSeuleFois(g, "u1", run);
    expect(run).toHaveBeenCalledTimes(2);
    const h = saisie("a");
    h.set(CLE_ENVOI, crypto.randomUUID());
    const boom = vi.fn().mockRejectedValueOnce(new Error("panne")).mockResolvedValueOnce(2);
    await expect(uneSeuleFois(h, "u1", boom)).rejects.toThrow("panne");
    await expect(uneSeuleFois(h, "u1", boom)).resolves.toBe(2);
  });

  it("une création qui ouvre sa page (redirection) n'est pas refaite au renvoi", async () => {
    const f = saisie("Commande");
    f.set(CLE_ENVOI, crypto.randomUUID());
    const run = vi.fn(async () => {
      throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/achats/commandes/1;307;" });
    });
    await expect(uneSeuleFois(f, "u1", run)).rejects.toThrow("NEXT_REDIRECT");
    await expect(uneSeuleFois(f, "u1", run)).rejects.toThrow("NEXT_REDIRECT");
    expect(run).toHaveBeenCalledTimes(1);
  });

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
