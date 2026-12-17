import { describe, expect, it } from "vitest";
import { PATH_HEADER, PATH_SIG_HEADER, signPath, verifiedPath } from "@/lib/auth/trusted-path";

const env = { ALTAIR_ENCRYPTION_KEY: "ab".repeat(32) };
const headers = (h: Record<string, string>) => (n: string) => h[n] ?? null;

describe("chemin de requête signé par le proxy", () => {
  it("accepte le chemin signé pour ce nonce", () => {
    const sig = signPath("/finance", "n1", env);
    expect(verifiedPath(headers({ [PATH_HEADER]: "/finance", [PATH_SIG_HEADER]: sig, "x-nonce": "n1" }), env)).toBe(
      "/finance",
    );
  });
  it("refuse un chemin sans signature, falsifié, rejoué avec un autre nonce ou signé avec une autre clé", () => {
    const sig = signPath("/tablette", "n1", env);
    expect(verifiedPath(headers({ [PATH_HEADER]: "/profil", "x-nonce": "n1" }), env)).toBe("");
    expect(verifiedPath(headers({ [PATH_HEADER]: "/profil", [PATH_SIG_HEADER]: sig, "x-nonce": "n1" }), env)).toBe("");
    expect(verifiedPath(headers({ [PATH_HEADER]: "/tablette", [PATH_SIG_HEADER]: sig, "x-nonce": "n2" }), env)).toBe(
      "",
    );
    expect(
      verifiedPath(headers({ [PATH_HEADER]: "/tablette", [PATH_SIG_HEADER]: sig, "x-nonce": "n1" }), {
        ALTAIR_ENCRYPTION_KEY: "cd".repeat(32),
      }),
    ).toBe("");
    expect(verifiedPath(headers({}), env)).toBe("");
  });
});
