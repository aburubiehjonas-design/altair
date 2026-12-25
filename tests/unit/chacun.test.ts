import { describe, expect, it, vi } from "vitest";
import { ECHECS_DE_SUITE_MAX, chacun } from "@/lib/ops/chacun";

// Audit 360° C12-026 : une erreur chez un restaurant n'arrête pas la tâche pour les suivants, et reste visible.
describe("tâche automatique, restaurant par restaurant", () => {
  const log = () => ({ error: vi.fn() });

  it("traite les suivants, écrit l'erreur au journal, puis fait échouer l'étape", async () => {
    const l = log();
    const suite = chacun("essai", l);
    const faits: number[] = [];
    for (const n of [1, 2, 3])
      await suite.essayer(`restaurant ${n}`, async () => {
        if (n === 2) throw new Error("ligne refusée");
        faits.push(n);
      });
    expect(faits).toEqual([1, 3]);
    expect(l.error).toHaveBeenCalledTimes(1);
    expect(() => suite.conclure()).toThrow("essai : 1 sur 3 en échec (ligne refusée)");
  });

  it("aucun échec : rien à signaler", async () => {
    const suite = chacun("essai", log());
    await suite.essayer("un", async () => {});
    expect(() => suite.conclure()).not.toThrow();
  });

  it("base injoignable : s'arrête au lieu d'essayer tous les restaurants", async () => {
    const suite = chacun("essai", log());
    let essais = 0;
    const tout = async () => {
      for (let i = 0; i < 1000; i++)
        await suite.essayer(`${i}`, async () => {
          essais++;
          throw new Error("connexion perdue");
        });
    };
    await expect(tout()).rejects.toThrow("connexion perdue");
    expect(essais).toBe(ECHECS_DE_SUITE_MAX);
  });

  it("vingt documents en échec chez un seul restaurant : les autres sont traités (C12-035)", async () => {
    const suite = chacun("essai", log());
    const faits: string[] = [];
    for (let i = 0; i < 50; i++)
      await suite.essayer(`document ${i}`, () => Promise.reject(new Error("document illisible")), "A");
    for (const r of ["B", "C"]) await suite.essayer(`document de ${r}`, async () => void faits.push(r), r);
    expect(faits).toEqual(["B", "C"]);
    expect(() => suite.conclure()).toThrow("50 sur 52");
  });
});
