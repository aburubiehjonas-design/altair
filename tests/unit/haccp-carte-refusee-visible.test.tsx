import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { RoundRowCard } from "@/app/(app)/haccp/round-row";

const r = {
  id: "q1",
  name: "Frigo bar",
  location: "Bar",
  min: "0",
  max: "4",
  range: "0 à 4 °C",
  todayCount: 0,
  expected: 2,
  last: null,
  lastConform: null,
};
const carte = (hidden: boolean, faute: string | null) =>
  /<li[^>]*>/.exec(renderToString(<RoundRowCard r={r} hidden={hidden} canManage={false} faute={faute} />))![0];

/** C01-369 : le refus nommait un équipement que le filtre de zone cachait, l'écran ne bougeait pas. */
describe("relevés : la carte refusée se montre malgré le filtre de zone", () => {
  it("masquée par la zone, elle revient dès qu'elle est à corriger", () => {
    expect(carte(true, null)).toContain('hidden=""');
    expect(carte(true, "commentaire sans température")).not.toContain('hidden=""');
    expect(carte(false, null)).not.toContain('hidden=""');
  });
});
