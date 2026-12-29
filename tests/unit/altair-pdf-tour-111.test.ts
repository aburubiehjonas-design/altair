import { describe, expect, it } from "vitest";
import { inkBox } from "@/lib/pdf-engine/tilt";

describe("cadre de ce qui est dessiné (chantier 20, tour 111)", () => {
  const page = (dark: [number, number][]) => {
    const data = Buffer.alloc(10 * 8, 255);
    for (const [x, y] of dark) data[y * 10 + x] = 0;
    return { width: 10, height: 8, per: 1 as const, data };
  };
  it("serre le dessin, ou rien si la page est blanche", () => {
    expect(
      inkBox(
        page([
          [2, 1],
          [7, 5],
        ]),
      ),
    ).toEqual({ x0: 2, y0: 1, x1: 8, y1: 6 });
    expect(inkBox(page([]))).toBeNull();
  });
});
