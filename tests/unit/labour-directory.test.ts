/** Annuaire public des affiches obligatoires : une panne ne retire pas des coordonnées déjà trouvées (C05-152). Données fictives. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { findLabourInspection, PATIENCE_ANNUAIRE, type DirectoryFetcher } from "@/lib/structure/labour-directory";

const HOUR = 3_600_000;
const office = {
  nom: "DDETS Exemple",
  adresse: '[{"numero_voie":"1 rue Exemple","code_postal":"75000","nom_commune":"Paris"}]',
  telephone: '[{"valeur":"01 00 00 00 00"}]',
};
const answers =
  (results: unknown): DirectoryFetcher =>
  async () => ({ ok: true, status: 200, json: async () => ({ results }) });
const down: DirectoryFetcher = async () => {
  throw new Error("panne");
};
const refused: DirectoryFetcher = async () => ({ ok: false, status: 503, json: async () => ({}) });

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-12-27T10:00:00Z") }));
afterEach(() => void vi.useRealTimers());

it("garde le service trouvé pendant une panne, puis le relit une heure après", async () => {
  expect(await findLabourInspection("75001", answers([office]))).toMatchObject({
    name: "DDETS Exemple",
    phone: "01 00 00 00 00",
  });
  vi.advanceTimersByTime(8 * 24 * HOUR);
  expect((await findLabourInspection("75001", down))?.name).toBe("DDETS Exemple");
  vi.advanceTimersByTime(2 * HOUR);
  expect((await findLabourInspection("75001", refused))?.name).toBe("DDETS Exemple");
  vi.advanceTimersByTime(2 * HOUR);
  expect((await findLabourInspection("75001", answers([{ ...office, nom: "DDETS Nouvelle" }])))?.name).toBe(
    "DDETS Nouvelle",
  );
});
it("sans réponse connue, rien n'est inventé ; un service retiré de l'annuaire disparaît", async () => {
  expect(await findLabourInspection("69001", down)).toBeNull();
  vi.advanceTimersByTime(2 * HOUR);
  expect(await findLabourInspection("69001", answers([office]))).not.toBeNull();
  vi.advanceTimersByTime(8 * 24 * HOUR);
  expect(await findLabourInspection("69001", answers([]))).toBeNull();
});
it("annuaire muet : on ne l'attend pas, un seul appel part et sa réponse sert à la lecture suivante (C10-189)", async () => {
  let repondre = () => {};
  let appels = 0;
  const lent: DirectoryFetcher = () => {
    appels++;
    return new Promise((r) => {
      repondre = () => r({ ok: true, status: 200, json: async () => ({ results: [office] }) });
    });
  };
  const deux = Promise.all([findLabourInspection("33000", lent), findLabourInspection("33000", lent)]);
  await vi.advanceTimersByTimeAsync(PATIENCE_ANNUAIRE);
  expect(await deux).toEqual([null, null]);
  const suivante = findLabourInspection("33000", lent);
  await vi.advanceTimersByTimeAsync(0);
  expect(await suivante).toBeNull();
  expect(appels).toBe(1);
  repondre();
  await vi.advanceTimersByTimeAsync(0);
  expect((await findLabourInspection("33000", down))?.name).toBe("DDETS Exemple");
});
