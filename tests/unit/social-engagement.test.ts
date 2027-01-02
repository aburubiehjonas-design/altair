import { describe, expect, it } from "vitest";
import { accountStats, adaptCaption, compareAccounts, parseUsernames } from "@/lib/social/engagement";
import { META_SCOPES, discoverAccount, listComments, replyToComment, type MetaFetcher } from "@/lib/social/meta";

const conn = { token: "t", pageId: "100200300", igUserId: "17841400000000001" };
const reply =
  (body: unknown, status = 200): MetaFetcher =>
  async () => ({
    status,
    text: async () => JSON.stringify(body),
  });

describe("adaptCaption", () => {
  it("remplace le nom, le quartier et le mot-dièse exact, rien d'autre", () => {
    expect(
      adaptCaption(
        "Le Soleil vous attend à Paris 11e ! #LeSoleil #paris11 Soleil d'hiver",
        { name: "Le Soleil", place: "Paris 11e" },
        { name: "La Lune", place: "Paris 3e" },
      ),
    ).toBe("La Lune vous attend à Paris 3e ! #LaLune #paris11 Soleil d'hiver");
    // Même quartier ou quartier inconnu : inchangé.
    expect(adaptCaption("À Paris 11e", { name: "A", place: "Paris 11e" }, { name: "B", place: null })).toBe(
      "À Paris 11e",
    );
  });
});

describe("recopie : petits mots et plats (C04-481)", () => {
  const go = (t: string, from: [string, string | null], to: [string, string | null]) =>
    adaptCaption(t, { name: from[0], place: from[1] }, { name: to[0], place: to[1] });
  it("accorde le petit mot avec le nouveau nom", () => {
    const s: [string, null] = ["Le Soleil", null];
    expect(go("Ce soir au Soleil, l'équipe du Soleil vous attend. Au Soleil !", s, ["La Lune", null])).toBe(
      "Ce soir à La Lune, l'équipe de La Lune vous attend. À La Lune !",
    );
    expect(go("Ce soir chez Allard, la carte d'Allard", ["Allard", null], ["Le Patio", null])).toBe(
      "Ce soir au Patio, la carte du Patio",
    );
    expect(go("À Lyon, le goût de Lyon", ["A b", "Lyon"], ["C d", "Le Mans"])).toBe("Au Mans, le goût du Mans");
  });
  it("laisse les plats et les mots courants", () => {
    const f: [string, string] = ["La Table", "Paris"],
      t: [string, string] = ["Chez Paul", "Lyon"];
    expect(go("Paris-Brest et jambon de Paris, à Paris. La table est prête à La Table", f, t)).toContain(
      "Paris-Brest et jambon de Paris, à Lyon.",
    );
    expect(go("Votre table, la table du chef", f, t)).toBe("Votre table, la table du chef");
    expect(go("Déjeunez au soleil", ["Le Soleil", null], ["La Lune", null])).toBe("Déjeunez au soleil");
  });
});

describe("recopie : contre-audit (C04-482)", () => {
  const go = (t: string, a: string, pa: string | null, b: string, pb: string | null) =>
    adaptCaption(t, { name: a, place: pa }, { name: b, place: pb });
  it("un mot courant en début de phrase n'est pas le nom du restaurant", () => {
    expect(go("La table est prête à La Table", "La Table", null, "Chez Ana", null)).toBe("La table est prête chez Ana");
  });
  it("spécialités, stations et rues gardent leur ville", () => {
    expect(go("Pain d'épices de Dijon, à Dijon", "Aa Bb", "Dijon", "Cc", "Nancy")).toBe(
      "Pain d'épices de Dijon, à Nancy",
    );
    expect(go("Paris 11e, métro Paris Gare de Lyon", "Aa Bb", "Paris 11e", "Cc", "Lyon")).toBe(
      "Lyon, métro Paris Gare de Lyon",
    );
    expect(go("Près de la gare de Lyon", "Aa Bb", "Lyon", "Cc", "Paris")).toBe("Près de la gare de Lyon");
  });
  it("un mot-dièse prend la ville seule", () => {
    expect(go("Chez Paul, Lyon 2e #lyon #chezpaul", "Chez Paul", "Lyon 2e", "Le Patio", "Paris 11e")).toBe(
      "Le Patio, Paris 11e #Paris #LePatio",
    );
    expect(go("À Paris 1er arrondissement", "Aa Bb", "Paris 11e", "Cc", "Lyon")).toBe("À Lyon");
  });
  it("un lien, une adresse ou un compte n'est jamais réécrit (C04-491)", () => {
    const vers = (t: string) => go(t, "Paul", "Lyon", "Le Patio", "Paris 11e");
    for (const t of [
      "https://exemple.fr/lyon",
      "https://exemple.fr/a,lyon?ville=lyon&nom=paul",
      "contact@lyon.fr",
      "www.lyon.fr/paul",
      "paul-lyon.fr",
      "lyon.exemple.com/carte",
      "PAUL-LYON.FR",
      "@paul.lyon",
      "bit.ly/lyon",
    ])
      expect(vers(t)).toBe(t);
    expect(vers("Lyon : réservez sur https://exemple.fr/lyon, ou à contact@lyon.fr. Paul, Lyon.")).toBe(
      "Paris 11e : réservez sur https://exemple.fr/lyon, ou à contact@lyon.fr. Le Patio, Paris 11e.",
    );
    expect(vers("Le menu de exemple.fr/lyon à Lyon.Venez")).toBe("Le menu de exemple.fr/lyon à Paris 11e.Venez");
    expect(vers("lyon#lyon")).toBe("Paris 11e#Paris");
    expect(vers("#lyon#paul")).toBe("#Paris#LePatio");
    expect(vers("#paul_lyon, #top_lyon")).toBe("#LePatio_Paris, #top_Paris");
  });
  it("« arrondissement » part avec le numéro", () => {
    expect(go("À Lyon 2e arrondissement", "Aa Bb", "Lyon 2e", "Cc", "Aix-en-Provence")).toBe("À Aix-en-Provence");
    expect(go("À Lyon 2e arrondissement", "Aa Bb", "Lyon 2e", "Cc", "Paris 11e")).toBe("À Paris 11e arrondissement");
    expect(go("À Lyon 3e", "Aa Bb", "Lyon 2e arrondissement", "Cc", "Nantes")).toBe("À Nantes");
  });
  it("la ville sans arrondissement change aussi, sauf dans la même ville", () => {
    expect(go("Le meilleur de Paris, à Paris 11e", "Aa Bb", "Paris 11e", "Cc", "Lyon")).toBe(
      "Le meilleur de Lyon, à Lyon",
    );
    expect(go("Le meilleur de Paris", "Aa Bb", "Paris 11e", "Cc", "Paris 3e")).toBe("Le meilleur de Paris");
  });
});

describe("accountStats / compareAccounts", () => {
  const acc = (username: string, followers: number | null, step: number, likes: number) => ({
    username,
    followers,
    posts: 10,
    media: Array.from({ length: 5 }, (_, i) => ({
      at: new Date(Date.UTC(2026, 11, 20) - i * step * 86_400_000).toISOString(),
      likes,
      comments: 2,
    })),
  });
  it("moyennes entières, rythme au dixième, réactions pour 1 000 abonnés", () => {
    expect(accountStats(acc("moi", 1000, 7, 30))).toMatchObject({
      avgLikes: 30,
      avgComments: 2,
      perWeek: "1,0",
      engagementPerThousand: 32,
    });
    expect(accountStats(acc("vite", 500, 2, 40)).perWeek).toBe("3,5");
    expect(accountStats({ username: "vide", followers: null, posts: null, media: [] })).toMatchObject({
      avgLikes: null,
      perWeek: null,
      engagementPerThousand: null,
    });
  });
  it("phrases : abonnés, rythme, réactions", () => {
    const me = accountStats(acc("moi", 1000, 7, 30));
    const f = compareAccounts(me, [accountStats(acc("vite", 2000, 2, 200)), accountStats(acc("lent", 300, 14, 5))]);
    expect(f[0]).toBe("1 compte a plus d'abonnés que vous.");
    expect(f[1]).toMatch(/^@vite publie plus souvent que vous \(3,5 par semaine contre 1,0\)/);
    expect(f[2]).toMatch(/^@vite fait réagir davantage \(101 interactions/);
  });
  it("noms de comptes : @, lien, majuscules, doublons, le sien, invalides", () => {
    expect(parseUsernames("@A_b, https://instagram.com/c.d/ a_b moi  x!y", "moi")).toEqual({
      ok: ["a_b", "c.d"],
      bad: ["x!y"],
    });
    expect(parseUsernames("resto1 et resto2 & @et", null)).toEqual({ ok: ["resto1", "resto2", "et"], bad: [] });
    // C04-497 : lien d'une publication, story, ponctuation autour du nom.
    expect(
      parseUsernames(
        "https://www.instagram.com/p/DhIICr/ instagram.com/stories/resto3/12 (@resto4) resto_5. @reel instagram.com/share/x",
        null,
      ),
    ).toEqual({
      ok: ["resto3", "resto4", "resto_5", "reel"],
      bad: ["https://www.instagram.com/p/DhIICr/", "instagram.com/share/x"],
    });
  });
});

describe("Meta : commentaires et Business Discovery", () => {
  it("autorisations demandées", () => {
    // v0.762.1 : instagram_manage_comments et pages_read_user_content ne sont pas encore dans l'application Meta ;
    // les demander bloque toute la connexion (« Invalid Scopes »).
    expect(META_SCOPES).not.toContain("instagram_manage_comments");
    expect(META_SCOPES).not.toContain("pages_read_user_content");
    // pages_manage_engagement entraîne pages_read_user_content (dépendance ajoutée par Facebook).
    expect(META_SCOPES).not.toContain("pages_manage_engagement");
  });
  it("commentaires Instagram et Facebook lus, réponse de la page repérée, lignes invalides ignorées", async () => {
    const ig = await listComments(
      conn,
      "instagram",
      "1790001",
      "Mon_Resto",
      reply({
        data: [
          {
            id: "1781",
            text: "Top",
            username: "ana",
            timestamp: "2026-12-19T10:00:00+0000",
            replies: { data: [{ username: "mon_resto" }] },
          },
          { id: "1782", text: "", username: "bob", timestamp: "2026-12-19T10:00:00+0000" },
          { id: "x", text: "pirate", timestamp: "2026-12-19T10:00:00+0000" },
        ],
      }),
    );
    expect(ig).toEqual([
      {
        id: "1781",
        network: "instagram",
        author: "ana",
        text: "Top",
        createdAt: "2026-12-19T10:00:00+0000",
        answered: true,
      },
      // Photo ou autocollant seul : montré, à répondre (tour 38). L'identifiant invalide reste ignoré.
      {
        id: "1782",
        network: "instagram",
        author: "bob",
        text: "(photo, GIF ou autocollant, sans texte)",
        createdAt: "2026-12-19T10:00:00+0000",
        answered: false,
      },
    ]);
    const fb = await listComments(
      conn,
      "facebook",
      "100200300_5",
      null,
      reply({
        data: [
          {
            id: "5_1",
            message: "Bravo",
            from: { name: "Léa" },
            created_time: "2026-12-19T10:00:00+0000",
            comments: { data: [{ from: { id: "999" } }] },
          },
        ],
      }),
    );
    expect(fb[0]).toMatchObject({ author: "Léa", answered: false });
    await expect(listComments(conn, "instagram", "../me", null, reply({}))).rejects.toThrow(/inconnue/);
  });
  it("question posée après notre réponse : le commentaire redevient à répondre (tour 89)", async () => {
    const at = (h: number) => `2026-12-19T${String(h).padStart(2, "0")}:00:00+0000`;
    const lire = async (...replies: [string, string, number][]) =>
      (
        await listComments(
          conn,
          "instagram",
          "1790001",
          "Mon_Resto",
          reply({
            data: [
              {
                id: "1781",
                text: "Ouvert samedi ?",
                username: "ana",
                timestamp: at(8),
                replies: { data: replies.map(([username, text, h]) => ({ username, text, timestamp: at(h) })) },
              },
            ],
          }),
        )
      )[0]!;
    // L'ordre rendu par Meta n'est pas garanti : seules les dates comptent.
    expect(await lire(["ana", "Et le dimanche ?", 10], ["mon_resto", "Oui !", 9])).toMatchObject({
      answered: false,
      suite: { text: "Et le dimanche ?", createdAt: at(10) },
    });
    expect(await lire(["mon_resto", "Oui !", 9], ["ana", "Merci !", 10])).toMatchObject({
      answered: true,
      suite: { text: "Merci !" },
    });
    const fini = await lire(["mon_resto", "Oui !", 9], ["ana", "Et dimanche ?", 10], ["mon_resto", "Aussi.", 11]);
    expect(fini.answered).toBe(true);
    expect(fini.suite).toBeUndefined();
    // Une autre personne qui bavarde sous le commentaire ne le rouvre pas.
    expect((await lire(["mon_resto", "Oui !", 9], ["bob", "On y va ?", 10])).answered).toBe(true);
    // Facebook, même règle.
    const [fb] = await listComments(
      conn,
      "facebook",
      "100200300_5",
      null,
      reply({
        data: [
          {
            id: "5_1",
            message: "Une table ?",
            from: { id: "77", name: "Léa" },
            created_time: at(8),
            comments: {
              data: [
                { from: { id: conn.pageId }, message: "Oui", created_time: at(9) },
                { from: { id: "77" }, message: "Pour huit ?", created_time: at(10) },
              ],
            },
          },
        ],
      }),
    );
    expect(fb).toMatchObject({ answered: false, suite: { text: "Pour huit ?" } });
  });
  it("réponse : chemin selon le réseau", async () => {
    const seen: string[] = [];
    const f: MetaFetcher = async (url, init) => {
      seen.push(`${init.method} ${new URL(url).pathname} ${init.body}`);
      return { status: 200, text: async () => JSON.stringify({ id: "17812" }) };
    };
    expect(await replyToComment(conn, "instagram", "1781", "Merci !", f)).toBe("17812");
    await replyToComment(conn, "facebook", "5_1", "Merci", f);
    expect(seen).toEqual(["POST /v25.0/1781/replies message=Merci+%21", "POST /v25.0/5_1/comments message=Merci"]);
  });
  it("Business Discovery : chiffres, nom invalide, compte non professionnel", async () => {
    const a = await discoverAccount(
      conn,
      "@Voisin",
      reply({
        business_discovery: {
          username: "voisin",
          followers_count: 800,
          media_count: 50,
          media: { data: [{ timestamp: "2026-12-18T10:00:00+0000", like_count: 12, comments_count: 1 }] },
        },
      }),
    );
    expect(a).toEqual({
      username: "voisin",
      followers: 800,
      posts: 50,
      media: [{ at: "2026-12-18T10:00:00+0000", likes: 12, comments: 1 }],
    });
    await expect(discoverAccount(conn, "a b", reply({}))).rejects.toThrow(/invalide/);
    await expect(
      discoverAccount(conn, "perso", reply({ error: { code: 110, message: "Invalid user id" } }, 400)),
    ).rejects.toThrow(/non professionnel/);
    await expect(discoverAccount({ ...conn, igUserId: null }, "x", reply({}))).rejects.toThrow(/Aucun compte/);
  });
});
