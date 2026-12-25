import { describe, expect, it } from "vitest";
import { latestOnly } from "@/lib/react/latest-only";

// Audit 360°, chantier 08, tour 32 : la frappe sur un réseau lent n'empile plus les demandes.
describe("latestOnly", () => {
  const slow = () => {
    const calls: string[] = [];
    const release: (() => void)[] = [];
    const run = (v: string) => {
      calls.push(v);
      return new Promise<void>((done) => release.push(done));
    };
    return { calls, release, run };
  };
  const tick = () => new Promise((r) => setTimeout(r));

  it("pendant une demande, seule la dernière valeur est gardée", async () => {
    const { calls, release, run } = slow();
    const ask = latestOnly(run);
    const first = ask("bo");
    void ask("bou");
    void ask("bouc");
    expect(calls).toEqual(["bo"]);
    release[0]!();
    await tick();
    expect(calls).toEqual(["bo", "bouc"]);
    release[1]!();
    await first;
    void ask("x");
    expect(calls).toEqual(["bo", "bouc", "x"]);
  });

  it("une demande en échec ne bloque pas la suivante", async () => {
    let n = 0;
    const ask = latestOnly(async () => {
      n += 1;
      if (n === 1) throw new Error("panne");
    });
    await expect(ask("a")).rejects.toThrow("panne");
    await ask("b");
    expect(n).toBe(2);
  });
});
