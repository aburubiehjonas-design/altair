import { describe, expect, it } from "vitest";
import { costUsd } from "@/lib/ai/provider";

describe("coût estimé de l'assistant", () => {
  it("tarif par million de jetons, sans flottant", () => {
    expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0 })).toBe("4.000000");
    expect(costUsd({ input_tokens: 0, output_tokens: 1_000_000 })).toBe("20.000000");
    expect(
      costUsd({
        input_tokens: 1200,
        output_tokens: 150,
        cache_read_input_tokens: 10_000,
        cache_creation_input_tokens: 2000,
      }),
    ).toBe("0.019800");
    expect(costUsd({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: null })).toBe("0.000000");
  });
});
