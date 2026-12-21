import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PHONE_MORE_STEP } from "@/components/ui/phone-more";

describe("audit design lot 4", () => {
  it("la règle CSS des longues listes au téléphone suit PHONE_MORE_STEP", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain(`[data-phone-more="closed"] ul > li:nth-child(n + ${PHONE_MORE_STEP + 1})`);
    expect(css).toContain(`[data-phone-more="closed"] tbody > tr:nth-child(n + ${PHONE_MORE_STEP + 1})`);
  });
});
