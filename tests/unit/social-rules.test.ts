import { describe, expect, it } from "vitest";
import {
  captionProblems, cleanStats, closureEventContent, countHashtags, nextSlot, parisDay, parisInstant, parisTime, parseHashtags, pngSize, reviewVisualContent, statFigures, withHashtags,
} from "@/lib/social/rules";
import { MetaError, facebookStats, instagramStats, publishFacebook, publishInstagram, verifyPage, type MetaFetcher } from "@/lib/social/meta";

describe("heure de Paris", () => {
  it("convertit l'heure de Paris en instant, été comme hiver", () => {
    expect(parisInstant("2026-12-01", "11:00").toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(parisInstant("2026-07-01", "11:00").toISOString()).toBe("2026-07-01T09:00:00.000Z");
    expect(parisInstant("2026-03-29", "12:00").toISOString()).toBe("2026-03-29T10:00:00.000Z"); // jour du passage à l'heure d'été
    expect(parisDay(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(parisTime(new Date("2026-12-01T10:05:00Z"))).toBe("11:05");
    expect(() => parisInstant("2026-12-01", "24:00")).toThrow();
  });
  it("prochain créneau : aujourd'hui si l'heure n'est pas passée, sinon demain, jamais avant le jour minimal", () => {
    const now = parisInstant("2026-12-01", "09:00");
    expect(nextSlot(now, "11:00").toISOString()).toBe(parisInstant("2026-12-01", "11:00").toISOString());
    expect(nextSlot(now, "08:00").toISOString()).toBe(parisInstant("2026-12-02", "08:00").toISOString());
    expect(nextSlot(now, "11:00", "2026-12-04").toISOString()).toBe(parisInstant("2026-12-04", "11:00").toISOString());
  });
});

describe("légendes", () => {
  it("hashtags nettoyés, sans doublon, ajoutés sans dépasser 30", () => {
    expect(parseHashtags("#Bistrot Paris, #fait-maison ; café\n#bistrotparis")).toEqual(["#BistrotParis", "#faitmaison", "#cafe", "#bistrotparis"]);
    expect(parseHashtags(null)).toEqual([]);
    expect(withHashtags("Bonjour #cafe", ["#cafe", "#paris"])).toBe("Bonjour #cafe\n\n#paris");
    const full = Array.from({ length: 30 }, (_, i) => `#t${i}`).join(" ");
    expect(withHashtags(full, ["#paris"])).toBe(full);
    expect(countHashtags("#été #café_noir x#y")).toBe(3);
  });
  it("problèmes bloquants : vide, trop longue, trop de hashtags pour Instagram seulement", () => {
    expect(captionProblems("  ", ["facebook"])).toEqual(["La légende est vide."]);
    expect(captionProblems("x".repeat(2201), ["facebook"])[0]).toMatch(/trop longue/);
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(captionProblems(tags, ["facebook"])).toEqual([]);
    expect(captionProblems(tags, ["instagram"])[0]).toMatch(/30 hashtags/);
  });
});

describe("contenus automatiques", () => {
  it("fermeture exceptionnelle : date en toutes lettres, motif ou phrase par défaut", () => {
    expect(closureEventContent("2026-12-24", "Réveillon en famille", "2026-12-01")).toMatchObject({ title: "Fermeture exceptionnelle", when: "Jeudi 24 décembre", description: "Réveillon en famille" });
    expect(closureEventContent("2027-01-02", null, "2026-12-30").when).toBe("Samedi 2 janvier 2027");
    expect(closureEventContent("2027-01-02", "  ", "2026-12-30").description).toMatch(/fermés/);
  });
  it("avis : prénom et initiale seulement", () => {
    expect(reviewVisualContent({ rating: 5, author: "Marie Dupont", text: " Super ! ", sourceLabel: "Google" })).toEqual({ text: "Super !", author: "Marie D.", rating: 5, source: "Google" });
  });
});

describe("statistiques", () => {
  const at = new Date("2026-12-02T10:00:00Z");
  it("jamais 0 inventé : manquant sans lecture, total partiel signalé", () => {
    const rows: { id: string; networks: string[]; publishedAt: Date | null; statsAt: Date | null; stats: Record<string, Record<string, string>> }[] = [
      { id: "a", networks: ["instagram", "facebook"], publishedAt: at, statsAt: at, stats: { instagram: { reach: "100", likes: "5" }, facebook: { likes: "2" } } },
      { id: "b", networks: ["instagram"], publishedAt: at, statsAt: null, stats: {} },
      { id: "c", networks: ["instagram"], publishedAt: null, statsAt: null, stats: {} },
    ];
    const f = statFigures(rows, { from: "2026-12-01", to: "2026-12-31" }, "all", at);
    const reach = f.find((x) => x.key === "social.reach")!;
    expect(reach).toMatchObject({ value: "100", status: "real_unvalidated", reliability: "medium", evidence: ["a"] });
    expect(reach.warnings[0]).toMatch(/1 publication\(s\) sur 3/);
    expect(f.find((x) => x.key === "social.likes")!.value).toBe("7");
    expect(f.find((x) => x.key === "social.saved")).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(statFigures([], { from: "2026-12-01", to: "2026-12-31" }, "facebook", at)[0]).toMatchObject({ value: null, status: "missing" });
  });
  it("seuls les entiers positifs de Meta sont gardés", () => {
    expect(cleanStats({ reach: 12, likes: "4", comments: 1.5, shares: -1, saved: "abc", other: 3 })).toEqual({ reach: "12", likes: "4" });
  });
  it("taille d'un PNG lue dans l'en-tête", () => {
    const b = new Uint8Array(24);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, 1080); new DataView(b.buffer).setUint32(20, 1350);
    expect(pngSize(b)).toEqual({ w: 1080, h: 1350 });
    expect(pngSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

describe("client Meta (requêtes simulées)", () => {
  const calls: { url: string; method: string; body?: string; auth: string }[] = [];
  const reply = (map: (u: URL, m: string) => [number, unknown]): MetaFetcher => async (url, init) => {
    calls.push({ url, method: init.method, body: init.body, auth: init.headers.Authorization! });
    const [status, body] = map(new URL(url), init.method);
    return { status, text: async () => JSON.stringify(body) };
  };
  const conn = { token: "TOKEN", pageId: "111", igUserId: "222" };

  it("Instagram : conteneur puis publication, jeton en en-tête, jamais dans l'adresse", async () => {
    calls.length = 0;
    const f = reply((u, m) => m === "POST" && u.pathname.endsWith("/media") ? [200, { id: "333" }] : m === "POST" ? [200, { id: "444" }] : [200, { permalink: "https://www.instagram.com/p/abc/" }]);
    expect(await publishInstagram(conn, "https://altair.test/api/social/image/x", "Bonjour", f)).toEqual({ id: "444", permalink: "https://www.instagram.com/p/abc/" });
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(["POST /v23.0/222/media", "POST /v23.0/222/media_publish", "GET /v23.0/444"]);
    expect(new URLSearchParams(calls[0]!.body).get("caption")).toBe("Bonjour");
    expect(new URLSearchParams(calls[1]!.body).get("creation_id")).toBe("333");
    expect(calls.every((c) => c.auth === "Bearer TOKEN" && !c.url.includes("TOKEN"))).toBe(true);
    await expect(publishInstagram({ ...conn, igUserId: null }, "u", "c", f)).rejects.toThrow(/Aucun compte Instagram/);
  });

  it("Facebook : photo et légende ; erreurs traduites (jeton expiré, permission, indisponible)", async () => {
    const ok = reply((_u, m) => m === "POST" ? [200, { id: "555", post_id: "111_555" }] : [200, { permalink_url: "https://www.facebook.com/111_555" }]);
    expect(await publishFacebook(conn, "https://x/img", "Salut", ok)).toEqual({ id: "111_555", permalink: "https://www.facebook.com/111_555" });
    await expect(publishFacebook(conn, "u", "c", reply(() => [401, { error: { message: "expired", code: 190 } }]))).rejects.toThrow(/refusé ou expiré/);
    await expect(publishFacebook(conn, "u", "c", reply(() => [403, { error: { message: "no", code: 10 } }]))).rejects.toThrow(/Permission Meta manquante/);
    const down = await publishFacebook(conn, "u", "c", reply(() => [503, {}])).catch((e: unknown) => e);
    expect(down).toBeInstanceOf(MetaError);
    expect((down as MetaError).retryable).toBe(true);
    await expect(publishFacebook(conn, "u", "c", async () => { throw new Error("réseau"); })).rejects.toMatchObject({ retryable: true });
  });

  it("vérification de la page et statistiques", async () => {
    const v = await verifyPage("T", "111", reply(() => [200, { name: "Le Soleil", instagram_business_account: { id: "17841", username: "soleil" } }]));
    expect(v).toEqual({ pageName: "Le Soleil", igUserId: "17841", igUsername: "soleil" });
    await expect(verifyPage("T", "abc", reply(() => [200, {}]))).rejects.toThrow(/invalide/);
    const ig = await instagramStats(conn, "444", reply(() => [200, { data: [{ name: "reach", values: [{ value: 50 }] }, { name: "likes", total_value: { value: 7 } }] }]));
    expect(ig).toEqual({ reach: "50", likes: "7" });
    const fb = await facebookStats(conn, "111_555", reply((u) => u.pathname.endsWith("/insights") ? [403, { error: { code: 10 } }] : [200, { comments: { summary: { total_count: 3 } }, reactions: { summary: { total_count: 9 } } }]));
    expect(fb).toEqual({ likes: "9", comments: "3", shares: "0" });
  });
});
