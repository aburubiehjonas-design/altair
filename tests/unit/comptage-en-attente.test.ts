import { describe, expect, it } from "vitest";
import { queuedCounts } from "@/lib/stock/count-draft";

describe("comptage rouvert avec un envoi en attente (tour 83)", () => {
  const kept = {
    a: { packs: "2", units: "1" },
    b: { packs: "", units: "7" },
    c: { packs: "", units: "" },
    d: { packs: "", units: "4" },
  };
  it("ne tient pour « en attente » que les quantités vraiment dans l'envoi", () => {
    const fields: [string, string][] = [
      ["id", "x"],
      ["q:a", "13"],
      ["u:a", "kg"],
      ["q:b", "6"],
      ["q:c", ""],
    ];
    expect(Object.keys(queuedCounts(kept, fields, new Map([["a", "6"]])))).toEqual(["a", "c"]);
  });
});
