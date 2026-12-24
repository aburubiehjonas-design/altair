import { describe, expect, it } from "vitest";
import { CANCELLED, oneJobAtATime, withJobContext } from "@/lib/pdf-engine/exec";
import { toolById } from "@/lib/pdf-engine/catalog";
import { QUICK_TOOLS } from "@/lib/pdf-engine/run";

function gate() {
  let open = () => {};
  const closed = new Promise<void>((r) => (open = r));
  return { open, closed };
}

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
  it("les outils rapides existent tous", () => {
    for (const id of QUICK_TOOLS) expect(toolById(id), id).toBeTruthy();
  });
});
