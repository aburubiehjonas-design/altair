import { describe, expect, it } from "vitest";
import {
  MAX_CAPTION,
  captionProblems,
  carouselCrops,
  cleanStats,
  countHashtags,
  nextSlot,
  parisDay,
  parisInstant,
  parisTime,
  parseHashtags,
  pngSize,
  statFigures,
  withHashtags,
} from "@/lib/social/rules";
import { metaRenewal, renewalText } from "@/lib/social/renouvellement";
import {
  MetaError,
  exchangeMetaCode,
  facebookStats,
  instagramStats,
  listMetaPages,
  metaLoginUrl,
  publishFacebook,
  publishInstagram,
  readPageInfo,
  readPageRatings,
  updatePageInfo,
  verifyPage,
  type MetaFetcher,
} from "@/lib/social/meta";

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
    expect(parseHashtags("#Bistrot Paris, #fait-maison ; café\n#bistrotparis")).toEqual([
      "#BistrotParis",
      "#faitmaison",
      "#cafe",
    ]);
    expect(parseHashtags(null)).toEqual([]);
    // C04-496 : mots séparés par des espaces, autres alphabets, doublon de casse, nombre seul.
    expect(parseHashtags("bistrot paris terrasse brunch")).toEqual(["#bistrot", "#paris", "#terrasse", "#brunch"]);
    expect(parseHashtags("cuisine de saison")).toEqual(["#cuisinedesaison"]);
    for (const t of ["Bar Saint Martin", "Rue Saint Honoré", "Le Bar Saint Martin", "bar saint martin"])
      expect(parseHashtags(t), t).toHaveLength(1);
    expect(parseHashtags("fait maison")).toEqual(["#faitmaison"]);
    expect(parseHashtags("#中餐 ＃йогурт #Paris #paris #2027 #été2027")).toEqual([
      "#中餐",
      "#йогурт",
      "#Paris",
      "#ete2027",
    ]);
    expect(withHashtags("Bonjour #cafe", ["#cafe", "#paris"])).toBe("Bonjour #cafe\n\n#paris");
    // Instagram n'en accepte plus que 5 par légende : les suivants ne sont pas ajoutés (tour 83).
    expect(withHashtags("Bonjour #cafe", ["#a1", "#a2", "#a3", "#a4", "#a5"])).toBe("Bonjour #cafe\n\n#a1 #a2 #a3 #a4");
    const full = Array.from({ length: 30 }, (_, i) => `#t${i}`).join(" ");
    expect(withHashtags(full, ["#paris"])).toBe(full);
    // Tour 19 de l'appli MARKETING : autant de hashtags qu'il en tient, et jamais une légende coupée en silence.
    const presque = "a".repeat(MAX_CAPTION - 10);
    expect(withHashtags(presque, ["#paris", "#restaurant"])).toBe(`${presque}\n\n#paris`);
    const long = "a".repeat(MAX_CAPTION + 5);
    expect(withHashtags(long, ["#paris"])).toBe(long);
    expect(captionProblems(long, ["instagram"]).join(" ")).toMatch(/trop longue/);
    expect(countHashtags("#été #café_noir x#y")).toBe(3);
  });
  it("problèmes bloquants : vide, trop longue, trop de hashtags pour Instagram seulement", () => {
    expect(captionProblems("  ", ["facebook"])).toEqual(["La légende est vide."]);
    expect(captionProblems("x".repeat(2201), ["facebook"])[0]).toMatch(/trop longue/);
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(captionProblems(tags, ["facebook"])).toEqual([]);
    expect(captionProblems(tags, ["instagram"])[0]).toMatch(/30 hashtags/);
    // 20 comptes cités au plus chez Instagram ; une adresse e-mail n'en est pas un (tour 73).
    const cited = (n: number) => Array.from({ length: n }, (_, i) => `@ami.${i}`).join(" ");
    expect(captionProblems(`${cited(20)} contact@resto.fr`, ["instagram"])).toEqual([]);
    expect(captionProblems(cited(21), ["instagram"])[0]).toMatch(/20 comptes cités/);
    expect(captionProblems(cited(21), ["facebook"])).toEqual([]);
  });
});

describe("statistiques", () => {
  const at = new Date("2026-12-02T10:00:00Z");
  it("jamais 0 inventé : manquant sans lecture, total partiel signalé", () => {
    const rows: {
      id: string;
      networks: string[];
      publishedAt: Date | null;
      statsAt: Date | null;
      stats: Record<string, Record<string, string>>;
    }[] = [
      {
        id: "a",
        networks: ["instagram", "facebook"],
        publishedAt: at,
        statsAt: at,
        stats: { instagram: { reach: "100", likes: "5" }, facebook: { likes: "2" } },
      },
      { id: "b", networks: ["instagram"], publishedAt: at, statsAt: null, stats: {} },
      { id: "c", networks: ["instagram"], publishedAt: null, statsAt: null, stats: {} },
    ];
    const f = statFigures(rows, { from: "2026-12-01", to: "2026-12-31" }, "all", at);
    const reach = f.find((x) => x.key === "social.reach")!;
    expect(reach).toMatchObject({ value: "100", status: "real_unvalidated", reliability: "medium", evidence: ["a"] });
    expect(reach.warnings[0]).toMatch(/1 publication sur 3/);
    expect(f.find((x) => x.key === "social.likes")!.value).toBe("7");
    expect(f.find((x) => x.key === "social.saved")).toMatchObject({
      value: null,
      status: "missing",
      reliability: "none",
    });
    expect(statFigures([], { from: "2026-12-01", to: "2026-12-31" }, "facebook", at)[0]).toMatchObject({
      value: null,
      status: "missing",
    });
  });
  it("un chiffre que Facebook ne donne jamais ne rend pas le total « partiel » (C04-196)", () => {
    const rows = [
      {
        id: "a",
        networks: ["instagram", "facebook"],
        publishedAt: at,
        statsAt: at,
        stats: { instagram: { views: "40", reach: "30", saved: "3" }, facebook: { reach: "9" } },
      },
    ];
    const f = statFigures(rows, { from: "2026-12-01", to: "2026-12-31" }, "all", at);
    for (const [key, value] of [
      ["social.views", "40"],
      ["social.saved", "3"],
      ["social.reach", "39"],
    ])
      expect(f.find((x) => x.key === key)).toMatchObject({ value, reliability: "high", warnings: [] });
  });
  it("la date d'un chiffre est celle de sa lecture réussie, pas celle du dernier essai (C04-407)", () => {
    const lu = "2026-11-30T08:00:00.000Z";
    const row = { id: "a", networks: ["instagram"], publishedAt: at, statsAt: at };
    const date = (stats: Record<string, Record<string, string>>) =>
      statFigures([{ ...row, stats }], { from: "2026-11-01", to: "2026-12-31" }, "all", at).find(
        (x) => x.key === "social.reach",
      )!.lastSyncAt;
    expect(date({ instagram: { reach: "4", lu } })).toBe(lu);
    // Chiffres d'avant cette version, sans heure propre.
    expect(date({ instagram: { reach: "4" } })).toBe(at.toISOString());
  });
  it("seuls les entiers positifs de Meta sont gardés", () => {
    expect(cleanStats({ views: 30, reach: 12, likes: "4", comments: 1.5, shares: -1, saved: "abc", other: 3 })).toEqual(
      { views: "30", reach: "12", likes: "4" },
    );
  });
  it("taille d'un PNG lue dans l'en-tête", () => {
    const b = new Uint8Array(24);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, 1080);
    new DataView(b.buffer).setUint32(20, 1350);
    expect(pngSize(b)).toEqual({ w: 1080, h: 1350 });
    expect(pngSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

describe("client Meta (requêtes simulées)", () => {
  const calls: { url: string; method: string; body?: string; auth: string }[] = [];
  const reply =
    (map: (u: URL, m: string) => [number, unknown]): MetaFetcher =>
    async (url, init) => {
      calls.push({ url, method: init.method, body: init.body, auth: init.headers.Authorization! });
      const [status, body] = map(new URL(url), init.method);
      return { status, text: async () => JSON.stringify(body) };
    };
  const conn = { token: "TOKEN", pageId: "111", igUserId: "222" };

  it("Instagram : conteneur puis publication, jeton en en-tête, jamais dans l'adresse", async () => {
    calls.length = 0;
    const f = reply((u, m) =>
      m === "POST" && u.pathname.endsWith("/media")
        ? [200, { id: "333" }]
        : m === "POST"
          ? [200, { id: "444" }]
          : [200, { permalink: "https://www.instagram.com/p/abc/" }],
    );
    expect(await publishInstagram(conn, ["https://altair.test/api/social/image/x"], "Bonjour", "post", f)).toEqual({
      id: "444",
      permalink: "https://www.instagram.com/p/abc/",
    });
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /v25.0/222/media",
      "GET /v25.0/333",
      "POST /v25.0/222/media_publish",
      "GET /v25.0/444",
    ]);
    expect(new URLSearchParams(calls[0]!.body).get("caption")).toBe("Bonjour");
    expect(new URLSearchParams(calls[2]!.body).get("creation_id")).toBe("333");
    expect(calls.every((c) => c.auth === "Bearer TOKEN" && !c.url.includes("TOKEN"))).toBe(true);
    await expect(publishInstagram({ ...conn, igUserId: null }, ["u"], "c", "post", f)).rejects.toThrow(
      /Aucun compte Instagram/,
    );
  });

  it("Facebook : photo et légende ; erreurs traduites (jeton expiré, permission, indisponible)", async () => {
    const ok = reply((_u, m) =>
      m === "POST"
        ? [200, { id: "555", post_id: "111_555" }]
        : [200, { permalink_url: "https://www.facebook.com/111_555" }],
    );
    expect(await publishFacebook(conn, ["https://x/img"], "Salut", "post", ok)).toEqual({
      id: "111_555",
      permalink: "https://www.facebook.com/111_555",
    });
    await expect(
      publishFacebook(
        conn,
        ["u"],
        "c",
        "post",
        reply(() => [401, { error: { message: "expired", code: 190 } }]),
      ),
    ).rejects.toThrow(/refusé ou expiré : reliez de nouveau le compte dans Réglages › Connexions\.$/);
    await expect(
      publishFacebook(
        conn,
        ["u"],
        "c",
        "post",
        reply(() => [403, { error: { message: "no", code: 10 } }]),
      ),
    ).rejects.toThrow(/Permission Meta manquante.*acceptez toutes les demandes\.$/);
    // Explication prévue par Meta pour la personne : affichée à la place de la phrase technique (tour 78).
    await expect(
      publishFacebook(
        conn,
        ["u"],
        "c",
        "post",
        reply(() => [400, { error: { message: "Invalid parameter", code: 100, error_user_msg: "Photo illisible." } }]),
      ),
    ).rejects.toThrow("Meta a refusé la requête (Photo illisible).");
    // Meta répond lui-même qu'il est indisponible, ou la connexion n'a pas eu lieu : nouvel essai sans risque de doublon.
    const send = (f: Parameters<typeof publishFacebook>[4]) => publishFacebook(conn, ["u"], "c", "post", f);
    const down = await send(reply(() => [503, { error: { message: "indisponible", code: 2 } }])).catch(
      (e: unknown) => e,
    );
    expect(down).toBeInstanceOf(MetaError);
    expect((down as MetaError).retryable).toBe(true);
    await expect(
      send(async () => {
        throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      }),
    ).rejects.toMatchObject({ retryable: true });
    // Refus d'Instagram dits en français (appli MARKETING, tour 20) ; nouvel essai seulement quand il peut réussir.
    const refus = async (code: number, error_subcode?: number) =>
      (await send(reply(() => [400, { error: { message: "English text", code, error_subcode } }])).catch(
        (e: unknown) => e,
      )) as MetaError;
    for (const [code, retry] of [
      [36000, false],
      [36003, false],
      [352, false],
      [25, false],
      [9004, true],
      [9007, true],
    ] as const) {
      const e = await refus(code);
      expect(e.message, String(code)).not.toMatch(/English/);
      expect(e.retryable, String(code)).toBe(retry);
    }
    expect(await refus(4)).toMatchObject({ retryable: true });
    expect(await refus(4, 2207051)).toMatchObject({ retryable: false, message: expect.stringMatching(/spam/) });
    // Panne pendant la mise en ligne : peut-être parue, jamais relancée toute seule.
    expect(await refus(-1)).toMatchObject({
      retryable: false,
      message: expect.stringMatching(/peut-être déjà en ligne/),
    });
    // Aucune réponse claire à l'envoi qui met en ligne (v0.866) : jamais relancé tout seul, la publication est peut-être parue.
    await expect(send(reply(() => [503, {}]))).rejects.toMatchObject({ retryable: false });
    await expect(
      send(async () => {
        throw new Error("réseau");
      }),
    ).rejects.toMatchObject({ retryable: false });
  });

  it("vérification de la page et statistiques", async () => {
    const v = await verifyPage(
      "T",
      "111",
      reply(() => [200, { name: "Le Soleil", instagram_business_account: { id: "17841", username: "soleil" } }]),
    );
    expect(v).toEqual({ pageName: "Le Soleil", igUserId: "17841", igUsername: "soleil" });
    await expect(
      verifyPage(
        "T",
        "abc",
        reply(() => [200, {}]),
      ),
    ).rejects.toThrow(/invalide/);
    const ig = await instagramStats(
      conn,
      "444",
      reply(() => [
        200,
        {
          data: [
            { name: "reach", values: [{ value: 50 }] },
            { name: "likes", total_value: { value: 7 } },
          ],
        },
      ]),
    );
    expect(ig).toEqual({ reach: "50", likes: "7" });
    // Story : Instagram refuse toute la demande si elle contient les j'aime, commentaires ou enregistrements (C04-197).
    calls.length = 0;
    const story = await instagramStats(
      conn,
      "445",
      reply((x) =>
        /likes|comments|saved/.test(x.searchParams.get("metric") ?? "")
          ? [400, { error: { code: 100, message: "metric not supported" } }]
          : [200, { data: [{ name: "views", values: [{ value: 61 }] }] }],
      ),
      "story",
    );
    expect(story).toEqual({ views: "61" });
    expect(new URL(calls[0]!.url).searchParams.get("metric")).toBe("views,reach,shares");
    const fb = await facebookStats(
      conn,
      "111_555",
      reply((u) =>
        u.pathname.endsWith("/insights")
          ? [403, { error: { code: 10 } }]
          : [200, { comments: { summary: { total_count: 3 } }, reactions: { summary: { total_count: 9 } } }],
      ),
    );
    expect(fb).toEqual({ likes: "9", comments: "3", shares: "0" });
    calls.length = 0;
    const fb2 = await facebookStats(
      conn,
      "111_555",
      reply((u) =>
        u.pathname.endsWith("/insights")
          ? [200, { data: [{ name: "post_total_media_view_unique", values: [{ value: 42 }] }] }]
          : [200, {}],
      ),
    );
    expect(fb2.reach).toBe("42");
    expect(new URL(calls[1]!.url).searchParams.get("metric")).toBe("post_total_media_view_unique");
  });

  it("carrousel Instagram : une photo par élément, puis le carrousel avec la légende", async () => {
    calls.length = 0;
    let n = 600;
    const f = reply((u, m) =>
      m === "POST"
        ? [200, { id: String(++n) }]
        : [200, u.searchParams.get("fields") === "status_code" ? { status_code: "FINISHED" } : {}],
    );
    await publishInstagram(conn, ["https://a/1", "https://a/2", "https://a/3"], "Trois plats", "carrousel", f);
    const posts = calls.filter((c) => c.method === "POST").map((c) => new URLSearchParams(c.body));
    expect(posts.slice(0, 3).every((b) => b.get("is_carousel_item") === "true" && !b.get("caption"))).toBe(true);
    expect(posts[3]!.get("media_type")).toBe("CAROUSEL");
    expect(posts[3]!.get("children")).toBe("601,602,603");
    expect(posts[3]!.get("caption")).toBe("Trois plats");
    expect(posts[4]!.get("creation_id")).toBe("604");
  });

  it("story Instagram sans légende ; conteneur en erreur signalé", async () => {
    calls.length = 0;
    const ok = reply((u, m) => (m === "POST" ? [200, { id: "701" }] : [200, {}]));
    await publishInstagram(conn, ["https://a/1"], "ignorée", "story", ok);
    const b = new URLSearchParams(calls[0]!.body);
    expect(b.get("media_type")).toBe("STORIES");
    expect(b.get("caption")).toBeNull();
    const bad = reply((u, m) => (m === "POST" ? [200, { id: "702" }] : [200, { status_code: "ERROR" }]));
    await expect(publishInstagram(conn, ["https://a/1"], "x", "post", bad)).rejects.toThrow(/choisissez-en une autre/);
  });

  it("Facebook : plusieurs photos dans une publication, story photo", async () => {
    calls.length = 0;
    let n = 800;
    const f = reply((u, m) =>
      m === "POST" && u.pathname.endsWith("/feed")
        ? [200, { id: "111_900" }]
        : m === "POST" && u.pathname.endsWith("/photo_stories")
          ? [200, { success: true, post_id: "111_901" }]
          : m === "POST"
            ? [200, { id: String(++n) }]
            : [200, {}],
    );
    expect((await publishFacebook(conn, ["https://a/1", "https://a/2"], "Deux", "carrousel", f)).id).toBe("111_900");
    const feed = new URLSearchParams(calls.find((c) => c.url.endsWith("/feed"))!.body);
    expect(feed.get("attached_media[0]")).toBe(JSON.stringify({ media_fbid: "801" }));
    expect(feed.get("attached_media[1]")).toBe(JSON.stringify({ media_fbid: "802" }));
    expect(
      calls
        .filter((c) => c.url.endsWith("/photos"))
        .every((c) => new URLSearchParams(c.body).get("published") === "false"),
    ).toBe(true);
    expect((await publishFacebook(conn, ["https://a/1"], "", "story", f)).id).toBe("111_901");
  });

  it("connexion : adresse de la fenêtre Facebook, code échangé contre un jeton longue durée, pages avec Instagram", async () => {
    const url = new URL(metaLoginUrl("1234567", "https://altair.paris/connect/oauth/meta/retour", "ETAT"));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v25.0/dialog/oauth");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toContain("instagram_content_publish");
    expect(url.searchParams.get("state")).toBe("ETAT");
    calls.length = 0;
    const f = reply((u) =>
      u.pathname.endsWith("/oauth/access_token")
        ? [200, { access_token: u.searchParams.get("grant_type") ? "LONG" : "SHORT" }]
        : [
            200,
            {
              data: [
                {
                  id: "111",
                  name: "Le Soleil",
                  access_token: "PAGE",
                  instagram_business_account: { id: "17841", username: "soleil" },
                },
                { id: "x", access_token: "bad" },
              ],
            },
          ],
    );
    expect(await exchangeMetaCode({ appId: "1234567", appSecret: "S", redirectUri: "https://r" }, "CODE", f)).toBe(
      "LONG",
    );
    expect(new URL(calls[1]!.url).searchParams.get("fb_exchange_token")).toBe("SHORT");
    expect(await listMetaPages("LONG", f)).toEqual([
      { id: "111", name: "Le Soleil", token: "PAGE", igUserId: "17841", igUsername: "soleil" },
    ]);
  });

  it("page Facebook : lecture des infos, modification des seuls champs fournis", async () => {
    calls.length = 0;
    const f = reply((u, m) =>
      m === "POST"
        ? [200, { success: true }]
        : [
            200,
            {
              name: "Le Soleil",
              about: "Bistrot",
              emails: ["a@b.fr"],
              hours: { tue_1_open: "12:00", bad: "x" },
              followers_count: 12,
              link: "https://www.facebook.com/soleil",
            },
          ],
    );
    const recos = await readPageRatings(
      conn,
      reply(() => [
        200,
        {
          data: [
            { created_time: "2026-12-18T10:00:00+0000", recommendation_type: "positive", review_text: "Top !" },
            { created_time: "2026-12-10T10:00:00+0000", recommendation_type: "negative" },
            { created_time: "2019-01-01T10:00:00+0000", has_rating: true, rating: 4, review_text: "Ancien" },
            { created_time: "", recommendation_type: "positive" },
          ],
        },
      ]),
    );
    expect(calls.at(-1)!.url).toContain("/111/ratings?fields=created_time%2Crecommendation_type");
    expect(recos).toEqual([
      { createdAt: "2026-12-18T10:00:00+0000", type: "positive", rating: null, text: "Top !" },
      { createdAt: "2026-12-10T10:00:00+0000", type: "negative", rating: null, text: null },
      { createdAt: "2019-01-01T10:00:00+0000", type: null, rating: 4, text: "Ancien" },
    ]);
    const info = await readPageInfo(conn, f);
    expect(info).toMatchObject({ about: "Bistrot", email: "a@b.fr", hours: { tue_1_open: "12:00" }, followers: 12 });
    await updatePageInfo(conn, { about: "Nouveau", hours: { tue_1_open: "12:00", tue_1_close: "14:30" } }, f);
    const b = new URLSearchParams(calls.at(-1)!.body);
    expect(b.get("about")).toBe("Nouveau");
    expect(JSON.parse(b.get("hours")!)).toEqual({ tue_1_open: "12:00", tue_1_close: "14:30" });
    expect(b.get("phone")).toBeNull();
  });
});

describe("imageLooksWhole : jamais de décodage natif d'une image tronquée", () => {
  it("PNG complet accepté, PNG tronqué, JPEG sans fin et contenu inconnu refusés", async () => {
    const { imageLooksWhole } = await import("@/lib/social/rules");
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(20, 10);
    const png = new Uint8Array(await c.encode("png"));
    const jpg = new Uint8Array(await c.encode("jpeg", 80));
    expect(imageLooksWhole(png)).toBe(true);
    expect(imageLooksWhole(jpg)).toBe(true);
    expect(imageLooksWhole(png.subarray(0, png.length - 5))).toBe(false);
    expect(imageLooksWhole(png.subarray(0, 40))).toBe(false);
    expect(imageLooksWhole(jpg.subarray(0, jpg.length - 2))).toBe(false);
    expect(imageLooksWhole(new Uint8Array([1, 2, 3, 4]))).toBe(false);
  });
});

describe("carrousel Instagram : photos recadrées sur la première (tour 77)", () => {
  it("mêmes formats : rien ; format différent : son rang", () => {
    expect(carouselCrops([1.5, 1.5, 1.49])).toEqual([]);
    expect(carouselCrops([0.75, 1.5, 0.8, 1])).toEqual([2, 4]); // 3:4 est déjà ramené à 4:5
    expect(carouselCrops([2.2, 1.91])).toEqual([]);
  });
  it("photo pas encore chargée : aucune fausse alerte", () => {
    expect(carouselCrops([null, 1.5])).toEqual([]);
    expect(carouselCrops([1.5, null, 1])).toEqual([3]);
    expect(carouselCrops([])).toEqual([]);
  });
});

describe("accès Meta à renouveler (tour 83)", () => {
  const at = (instagram: string | null, all: string | null = null) => ({ all, instagram });
  const NOW = new Date("2026-12-20T09:00:00Z");
  it("annonce la date la plus proche, avec « 1er », deux semaines avant", () => {
    const r = metaRenewal(at("2027-01-01T11:00:00Z"), true, NOW)!;
    expect(renewalText(r)).toBe("Accès à Instagram à renouveler avant le 1er janvier");
    expect(renewalText(metaRenewal(at("2026-12-01T11:00:00Z"), true, NOW)!)).toBe(
      "Accès à Instagram terminé depuis le 1er décembre",
    );
    expect(metaRenewal(at("2027-01-01T11:00:00Z", "2026-12-25T11:00:00Z"), true, NOW)).toMatchObject({
      what: "Facebook et Instagram",
      expired: false,
    });
  });
  it("trop loin, inconnue ou sans compte Instagram : rien", () => {
    expect(metaRenewal(at("2027-01-10T11:00:00Z"), true, NOW)).toBeNull();
    expect(metaRenewal(at("2026-12-25T11:00:00Z"), false, NOW)).toBeNull();
    expect(metaRenewal(null, true, NOW)).toBeNull();
    expect(metaRenewal(at("pas une date"), true, NOW)).toBeNull();
  });
});
