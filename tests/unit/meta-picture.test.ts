import { describe, expect, it } from "vitest";
import { inlineMetaPicture } from "@/lib/social/meta";

const img = (body: Uint8Array<ArrayBuffer>, type = "image/jpeg", status = 200) =>
  (async () => new Response(body, { status, headers: { "content-type": type } })) as unknown as typeof fetch;

describe("photo de profil Instagram copiée en data:", () => {
  it("copie une image fbcdn en data:", async () => {
    const out = await inlineMetaPicture("https://scontent-bru2-1.xx.fbcdn.net/v/a.jpg", img(new Uint8Array([1, 2, 3])));
    expect(out).toBe("data:image/jpeg;base64,AQID");
  });
  it("refuse tout autre hôte, http, type ou taille", async () => {
    let called = 0;
    const spy = (async () => {
      called++;
      return new Response("x");
    }) as unknown as typeof fetch;
    expect(await inlineMetaPicture("https://evil.example/a.jpg", spy)).toBeNull();
    expect(await inlineMetaPicture("https://fbcdn.net.evil.example/a.jpg", spy)).toBeNull();
    expect(await inlineMetaPicture("http://x.fbcdn.net/a.jpg", spy)).toBeNull();
    expect(await inlineMetaPicture("https://127.0.0.1/a.jpg", spy)).toBeNull();
    expect(called).toBe(0);
    expect(await inlineMetaPicture("https://x.cdninstagram.com/a", img(new Uint8Array([1]), "text/html"))).toBeNull();
    expect(await inlineMetaPicture("https://x.fbcdn.net/a", img(new Uint8Array(300_001)))).toBeNull();
    expect(await inlineMetaPicture("https://x.fbcdn.net/a", img(new Uint8Array([1]), "image/png", 404))).toBeNull();
    expect(await inlineMetaPicture(null)).toBeNull();
  });
});
