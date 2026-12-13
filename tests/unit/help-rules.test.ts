import { describe, expect, it } from "vitest";
import { RULE_HELP } from "@/lib/help/rules";

describe("Bulles « ? » (AUTONOMIE-005)", () => {
  it("chaque règle tient en une phrase de 25 mots au plus, avec une source officielle en https", () => {
    for (const [code, r] of Object.entries(RULE_HELP)) {
      expect(r.text.split(/\s+/).length, code).toBeLessThanOrEqual(25);
      expect(r.source.url, code).toMatch(/^https:\/\/[a-z0-9.-]+\.gouv\.fr\//);
    }
  });
});
