import { describe, expect, it } from "vitest";
import { readLimitedText } from "@/lib/http/limited-body";

const chunked = (parts: string[]) =>
  new Request("http://x/api", {
    method: "POST",
    body: new ReadableStream({
      start(c) {
        for (const p of parts) c.enqueue(new TextEncoder().encode(p));
        c.close();
      },
    }),
    // @ts-expect-error option Node pour un corps en flux
    duplex: "half",
  });

describe("readLimitedText (audit sécurité S-17)", () => {
  it("lit un petit corps", async () => {
    expect(await readLimitedText(new Request("http://x", { method: "POST", body: '{"a":1}' }), 100)).toBe('{"a":1}');
  });
  it("refuse un corps envoyé en morceaux sans Content-Length au-delà de la limite", async () => {
    expect(await readLimitedText(chunked(["a".repeat(3000), "b".repeat(3000)]), 4096)).toBeNull();
  });
  it("refuse un Content-Length annoncé trop grand", async () => {
    const r = new Request("http://x", { method: "POST", body: "x", headers: { "content-length": "999999" } });
    expect(await readLimitedText(r, 4096)).toBeNull();
  });
});
