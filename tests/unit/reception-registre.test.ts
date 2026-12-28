import { expect, it } from "vitest";
import { dlcDuRegistre, lotsSansDate, temperatureIllisible } from "@/lib/purchasing/reception-registre";
import { DLC_TROP_LOIN } from "@/lib/haccp/rules";
import { expiryLotSchema, receptionExpirySchema } from "@/lib/services/haccp/stock-expiry";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

it("C01-386 : un lot noté seul est gardé, pas celui d'un produit daté, mesuré ou non livré", () => {
  const f = form({
    "rl:seul": " L-88 ",
    "rq:seul": "3",
    "rl:date": "L-1",
    "rq:date": "3",
    "rd:date": "2026-12-30",
    "rl:mesure": "L-2",
    "rq:mesure": "3",
    "rl:absent": "L-3",
    "rq:absent": "0.0000",
    "rl:vide": "",
    "rq:vide": "3",
  });
  expect(lotsSansDate(f, ["seul", "date", "mesure", "absent", "vide"], new Set(["mesure"]))).toEqual([
    { lineId: "seul", lotNumber: "L-88" },
  ]);
});

it("C01-388 : une DDM passée ne part pas au registre comme une DLC dépassée", () => {
  const f = form({ "rk:a": "ddm", "rd:a": "2026-12-01", "rk:b": "dlc", "rd:b": "2026-12-01" });
  expect(dlcDuRegistre(f, "a", "2026-12-05")).toBeNull();
  expect(dlcDuRegistre(f, "a", "2026-11-30")).toBe("2026-12-01");
  expect(dlcDuRegistre(f, "b", "2026-12-05")).toBe("2026-12-01");
  expect(dlcDuRegistre(f, "c", "2026-12-05")).toBeNull();
});

it("C01-390 : une année mal tapée est refusée à la réception et sur un lot saisi à la main", () => {
  const dit = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
    r.error?.issues.map((i) => i.message) ?? [];
  expect(dit(receptionExpirySchema.safeParse({ expiresOn: "2062-01-15" }))).toEqual([DLC_TROP_LOIN]);
  expect(dit(expiryLotSchema.safeParse({ expiresOn: "2062-01-15" }))).toContain(DLC_TROP_LOIN);
  expect(receptionExpirySchema.safeParse({ expiresOn: null }).success).toBe(true);
});

it("C01-391 : une température illisible est dite avant l'enregistrement", () => {
  expect(temperatureIllisible(form({ "rt:a": "3,5", "rt:b": "" }), ["a", "b", "c"])).toBeNull();
  expect(temperatureIllisible(form({ "rt:a": "-18", "rt:b": "3.,5" }), ["a", "b"])).toMatch(/illisible.*Rien n'est/);
});
