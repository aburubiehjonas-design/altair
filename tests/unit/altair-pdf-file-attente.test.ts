import { describe, expect, it } from "vitest";
import { CANCELLED, oneJobAtATime, runEngine, withJobContext } from "@/lib/pdf-engine/exec";
import { withTenant } from "@/lib/db/tenant";
import { toolById } from "@/lib/pdf-engine/catalog";
import { QUICK_TOOLS } from "@/lib/pdf-engine/run";

function gate() {
  let open = () => {};
  const closed = new Promise<void>((r) => (open = r));
  return { open, closed };
}

const [A, B, C] = ["a", "b", "c"].map((x) => `${x.repeat(8)}-0000-4000-8000-000000000000`) as [string, string, string];

describe("file d'attente d'AltairPDF", () => {
  it("un traitement rapide n'attend pas derrière une longue lecture", async () => {
    const g = gate();
    const long = oneJobAtATime(() => g.closed.then(() => "long"));
    await expect(oneJobAtATime(async () => "court", "rapide")).resolves.toBe("court");
    g.open();
    await expect(long).resolves.toBe("long");
  });
  it("annuler en attendant libère la place aussitôt, et le rang affiché avance", async () => {
    const g = gate();
    const steps: string[] = [];
    const first = oneJobAtATime(() => g.closed);
    const stop = new AbortController();
    const second = withJobContext({ signal: stop.signal }, () => oneJobAtATime(async () => "jamais"));
    const third = withJobContext({ onStep: (s) => steps.push(s) }, () => oneJobAtATime(async () => "trois"));
    expect(steps).toEqual(["En attente : 2 traitements avant le vôtre"]);
    stop.abort();
    await expect(second).rejects.toThrow(CANCELLED);
    expect(steps.at(-1)).toBe("En attente : un traitement avant le vôtre");
    g.open();
    await first;
    await expect(third).resolves.toBe("trois");
    await expect(oneJobAtATime(async () => "libre")).resolves.toBe("libre");
  });
  // C13-160 : une entreprise ne garde pas la file pour elle.
  it("chaque entreprise passe à son tour, et le rang affiché est le vrai", async () => {
    const g = gate();
    const order: string[] = [];
    const steps: string[] = [];
    const ask = (company: string, name: string, onStep?: (s: string) => void) =>
      withTenant(company, () => withJobContext({ onStep }, () => oneJobAtATime(async () => order.push(name))));
    const first = withTenant(A, () => oneJobAtATime(() => g.closed));
    const others = [ask(A, "A2"), ask(A, "A3"), ask(A, "A4"), ask(B, "B1", (s) => steps.push(s)), ask(C, "C1")];
    expect(steps[0]).toBe("En attente : un traitement avant le vôtre");
    g.open();
    await Promise.all([first, ...others]);
    expect(order).toEqual(["B1", "C1", "A2", "A3", "A4"]);
  });
  it("une entreprise qui a rempli ses places n'empêche pas les autres d'entrer", async () => {
    const g = gate();
    const ask = (company: string) => withTenant(company, () => oneJobAtATime(async () => company));
    const first = withTenant(A, () => oneJobAtATime(() => g.closed));
    const waiting = Array.from({ length: 6 }, () => ask(A));
    await expect(ask(A)).rejects.toThrow("réessayez dans une minute");
    const other = ask(B);
    g.open();
    await expect(other).resolves.toBe(B);
    await Promise.all([first, ...waiting]);
  });
  it("un traitement trop long est arrêté, le dit, et rend la place", async () => {
    // L'outil arrêté laisse un résultat incomplet : le traitement ne doit pas continuer comme si de rien n'était.
    const long = oneJobAtATime(
      async () => {
        await new Promise((r) => setTimeout(r, 60));
        await runEngine("qpdf", ["--version"], { cwd: "/tmp" });
      },
      "lourd",
      0.0003,
    );
    const next = oneJobAtATime(async () => "suivant");
    await expect(long).rejects.toThrow("divisez le document");
    await expect(next).resolves.toBe("suivant");
  });
  it("les outils rapides existent tous", () => {
    for (const id of QUICK_TOOLS) expect(toolById(id), id).toBeTruthy();
  });
});
