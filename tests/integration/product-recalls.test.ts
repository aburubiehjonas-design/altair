import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";
import {
  checkRecallsNow,
  openRecallAlerts,
  recallOverview,
  runRecallWatch,
} from "@/lib/services/haccp/product-recalls";
import { printKitchenLabel } from "@/lib/services/haccp/kitchen-labels";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, coA: string;
const now = new Date("2026-12-01T09:00:00Z");

const record = (over: Record<string, unknown>) => ({
  id: 1,
  numero_fiche: "2026-12-0001",
  numero_version: 1,
  date_publication: "2026-11-30T10:00:00+00:00",
  categorie_produit: "alimentation",
  sous_categorie_produit: "lait et produits laitiers",
  marque_produit: "Fromagerie Dupont",
  libelle: "Comté AOP 18 mois",
  identification_produits: ["3760001234565$L2401$date limite de consommation$2026-12-20$"],
  motif_rappel: "listeria",
  risques_encourus: "listériose",
  lien_vers_la_fiche_rappel: "https://rappel.conso.gouv.fr/fiche-rappel/1/interne",
  ...over,
});
const fakeFetch = (results: unknown[]) =>
  (async (url: string | URL | Request) => {
    expect(String(url)).toContain("data.economie.gouv.fr");
    return new Response(JSON.stringify({ total_count: results.length, results }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rappels");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Rappels SAS" });
  coA = co.id;
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Chez le voisin" })).id;
  await createProduct(A.ctx, { name: "Comté 18 mois", unit: "kg", category: "food", barcode: "3760001234565" });
  await recordTrace(
    A.ctx,
    {
      establishmentId: est,
      productLabel: "Yaourt nature brebis",
      brand: "Ferme Martin",
      usage: "reception",
      lotNumber: "A77",
    },
    null,
  );
  await recordTrace(
    B.ctx,
    { establishmentId: estB, productLabel: "Beurre doux", brand: "Laiterie X", usage: "reception", lotNumber: "B12" },
    null,
  );
});
afterAll(async () => {
  await pool.end();
});

describe("veille RappelConso", () => {
  it("lit les fiches et ouvre une action corrective seulement chez le restaurant concerné", async () => {
    const r = await runRecallWatch(now, {
      fetchImpl: fakeFetch([
        record({}),
        record({
          id: 2,
          libelle: "Yaourt brebis vanille",
          marque_produit: "Ferme Martin",
          identification_produits: [],
        }),
        record({ id: 3, categorie_produit: "maison-habitat" }),
      ]),
      force: true,
    });
    expect(r.fetched).toBe(2);
    expect(r.opened).toBe(2);
    const acts = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.source, "rappel_produit"));
    expect(acts.every((a) => a.organizationId === A.ctx.organizationId)).toBe(true);
    expect(acts.map((a) => a.title).sort()).toEqual([
      "Rappel produit (probablement concerné) : Comté AOP 18 mois · Fromagerie Dupont",
      "Rappel produit (à vérifier) : Yaourt brebis vanille · Ferme Martin",
    ]);
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "rappel_produit"));
    expect(notes.length).toBeGreaterThan(0);
  });
  it("ne rouvre rien au passage suivant (une action par rappel et par établissement)", async () => {
    const r = await runRecallWatch(new Date(now.getTime() + 3600_000), {
      fetchImpl: fakeFetch([record({})]),
      force: true,
    });
    expect(r.opened).toBe(0);
    await expect(checkRecallsNow(A.ctx, est, now)).resolves.toMatchObject({ opened: 0 });
  });
  it("affiche les rappels concernés, la recherche et l'état de la veille ; isolé par organisation", async () => {
    onTestFinished(aLaDate("2026-12-28T11:00:00Z"));
    const o = await recallOverview(A.ctx, est, { search: "comté", days: 365 });
    expect(o.mine).toHaveLength(2);
    expect(o.recent.map((x) => x.label)).toEqual(["Comté AOP 18 mois"]);
    expect(o.state?.lastSuccessAt).toBeTruthy();
    // Tour 113 : mots dans un autre ordre, au pluriel, avec un espace en trop, ou pris dans deux colonnes.
    for (const search of ["aop comtés", "comté  18", "Dupont comté"])
      expect((await recallOverview(A.ctx, est, { search, days: 365 })).recent.map((x) => x.label)).toEqual([
        "Comté AOP 18 mois",
      ]);
    const byCode = await recallOverview(A.ctx, est, { search: "3760001234565", days: 365 });
    expect(byCode.recent).toHaveLength(1);
    // C01-385 : code du carton, seul ou avec la date et le lot dans la même lecture de douchette.
    for (const search of ["13760001234562", "01137600012345621727011510L9999", "01130176204220001727011510L2401"])
      expect((await recallOverview(A.ctx, est, { search, days: 365 })).recent.map((x) => x.label)).toEqual([
        "Comté AOP 18 mois",
      ]);
    const autre = "01130176204220001727011510L9999";
    expect((await recallOverview(A.ctx, est, { search: autre, days: 365 })).recent).toEqual([]);
    // C01-229 : le lot de l'emballage, quelle que soit son écriture.
    for (const search of ["Lot L-2401", "L2401", "2401"])
      expect((await recallOverview(A.ctx, est, { search, days: 365 })).recent.map((x) => x.label)).toEqual([
        "Comté AOP 18 mois",
      ]);
    expect((await recallOverview(A.ctx, est, { search: "L2402", days: 365 })).recent).toEqual([]);
    // C01-228 : une fiche publiée il y a 60 jours se trouve par la recherche, sans entrer dans la liste des 30 jours.
    const R = schema.productRecalls;
    const [comte] = await db.select().from(R).where(eq(R.label, "Comté AOP 18 mois"));
    await db
      .update(R)
      .set({ publishedAt: new Date(Date.now() - 60 * 86_400_000) })
      .where(eq(R.id, comte!.id));
    expect((await recallOverview(A.ctx, est, { search: "comté" })).recent).toHaveLength(1);
    expect((await recallOverview(A.ctx, est)).recent.map((x) => x.label)).not.toContain("Comté AOP 18 mois");
    await db.update(R).set({ publishedAt: comte!.publishedAt }).where(eq(R.id, comte!.id));
    const ob = await recallOverview(B.ctx, estB, { days: 365 });
    expect(ob.mine).toHaveLength(0);
    await expect(recallOverview(B.ctx, est)).rejects.toThrow();
  });
  it("bandeau de l'accueil : rappels non traités, les plus sûrs d'abord ; rien chez le voisin", async () => {
    const alerts = await openRecallAlerts(A.ctx, est);
    expect(alerts.map((x) => [x.label, x.strength])).toEqual([
      ["Comté AOP 18 mois", "probable"],
      ["Yaourt brebis vanille", "a_verifier"],
    ]);
    expect(await openRecallAlerts(B.ctx, estB)).toEqual([]);
    await expect(openRecallAlerts(B.ctx, est)).rejects.toThrow();
  });
  it("la réponse d'un employé se voit sur la page, le rappel reste ouvert (C01-135)", async () => {
    const [first] = (await recallOverview(A.ctx, est, { days: 365 })).mine;
    const id = first!.action!.id;
    const cook = { ...A.ctx, role: "staff" as const };
    expect(await closeCorrectiveAction(cook, id, "Stock vérifié : produit non présent")).toEqual({ closed: false });
    const after = (await recallOverview(A.ctx, est, { days: 365 })).mine.find((x) => x.action?.id === id)!.action!;
    expect(after).toMatchObject({ closedAt: null, proposedAction: "Stock vérifié : produit non présent" });
    expect(after.proposedAt).toBeTruthy();
    expect((await openRecallAlerts(A.ctx, est)).map((x) => x.actionId)).toContain(id);
  });
  it("la clôture garde l'action menée", async () => {
    const [a] = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(
        and(
          eq(schema.haccpCorrectiveActions.source, "rappel_produit"),
          eq(schema.haccpCorrectiveActions.establishmentId, est),
        ),
      );
    await closeCorrectiveAction(A.ctx, a!.id, "Stock vérifié : lot non présent");
    const o = await recallOverview(A.ctx, est, { days: 365 });
    expect(o.mine.find((x) => x.action?.id === a!.id)?.action?.closedAt).toBeTruthy();
    expect((await openRecallAlerts(A.ctx, est)).map((x) => x.actionId)).not.toContain(a!.id);
  });
  it("C01-167 : le lot rappelé livré après la clôture ouvre un nouvel écart, une seule fois", async () => {
    const [comte] = (await recallOverview(A.ctx, est, { days: 365 })).mine.filter((x) => /Comté/.test(x.label));
    if (!comte!.action!.closedAt)
      await closeCorrectiveAction(A.ctx, comte!.action!.id, "Stock vérifié : lot non présent");
    expect((await checkRecallsNow(A.ctx, est, now)).opened).toBe(0);
    const recu = (lotNumber: string) =>
      recordTrace(
        A.ctx,
        {
          establishmentId: est,
          productLabel: "Comté 18 mois",
          brand: "Fromagerie Dupont",
          usage: "reception",
          lotNumber,
        },
        null,
      );
    // Même marque, autre lot : rien à rouvrir.
    await recu("L9999");
    expect((await checkRecallsNow(A.ctx, est, now)).opened).toBe(0);
    await recu("L2401");
    expect((await checkRecallsNow(A.ctx, est, now)).opened).toBe(1);
    expect((await checkRecallsNow(A.ctx, est, now)).opened).toBe(0);
    const both = (await recallOverview(A.ctx, est, { days: 365 })).mine.filter((x) => x.id === comte!.id);
    expect(both.map((x) => !!x.action!.closedAt)).toEqual([false, true]);
    expect(both[0]!.action!.detail).toMatch(/après la clôture.*lot L2401/);
  });
  it("C01-214 : le lot fournisseur noté sur une étiquette de cuisine est comparé, pas le numéro attribué ici", async () => {
    const site = (await createEstablishment(A.ctx, { companyId: coA, name: "Le Fournil" })).id;
    const label = (supplierLot: string | null) =>
      printKitchenLabel(
        A.ctx,
        { establishmentId: site, kind: "ouverture", productLabel: "Crème entamée", days: "3", supplierLot },
        now,
      );
    const own = (await label(null)).lotNumber;
    const recall = (id: number, lot: string) =>
      runRecallWatch(new Date(now.getTime() + id * 60_000), {
        fetchImpl: fakeFetch([
          record({
            id,
            libelle: "Crème fictive",
            marque_produit: "Laiterie Z",
            identification_produits: ["3760009999999$" + lot + "$date limite de consommation$2026-12-20$"],
          }),
        ]),
        force: true,
      });
    // Le rappel cite par hasard le numéro interne : ce n'est pas le lot du fournisseur.
    await recall(50, own);
    const mine = async () => (await recallOverview(A.ctx, site, { days: 365 })).mine.filter((x) => x.sourceId >= 50);
    expect(await mine()).toEqual([]);
    await label("L-70451");
    await recall(51, "70450 70451");
    const found = await mine();
    expect(found.map((x) => x.sourceId)).toEqual([51]);
    expect(found[0]!.action!.detail).toContain("lot L-70451 identique");
  });
  it("C01-292 : rappel étendu à un autre lot, ou autre lot rappelé livré ensuite : un nouvel écart, une seule fois", async () => {
    const site = (await createEstablishment(A.ctx, { companyId: coA, name: "Le Comptoir" })).id;
    const recu = (lotNumber: string) =>
      recordTrace(
        A.ctx,
        { establishmentId: site, productLabel: "Jambon fictif", brand: "Maison W", usage: "reception", lotNumber },
        null,
      );
    const passe = async (id: number, version: number, lots: string) => {
      await runRecallWatch(now, {
        fetchImpl: fakeFetch([
          record({
            id,
            numero_fiche: "2026-12-0292",
            numero_version: version,
            libelle: "Jambon fictif",
            marque_produit: "Maison W",
            identification_produits: ["3760008888888$" + lots + "$date limite de consommation$2026-12-20$"],
          }),
        ]),
        force: true,
      });
      const { mine } = await recallOverview(A.ctx, site, { days: 365 });
      return mine.filter((x) => x.sourceId >= 292).map((x) => x.action!);
    };
    await recu("J100");
    await recu("J200");
    const [first] = await passe(292, 1, "J100");
    expect(first!.detail).toContain("lot J100 identique");
    await closeCorrectiveAction(A.ctx, first!.id, "Lot J100 jeté");
    expect(await passe(292, 1, "J100")).toHaveLength(1);
    // Fiche étendue au lot J200, déjà en réserve avant la clôture.
    const etendue = await passe(292, 2, "J100, J200");
    expect(etendue.map((x) => !!x.closedAt)).toEqual([false, true]);
    expect(etendue[0]!.detail).toMatch(/^Un autre lot est aussi rappelé : Jambon fictif, lot J200\./);
    expect(await passe(292, 2, "J100, J200")).toHaveLength(2);
    // Autre lot rappelé livré alors que l'écart est encore ouvert : signalé tout de suite.
    expect(await passe(292, 3, "J100, J200, J300")).toHaveLength(2);
    await recu("J300");
    expect(await passe(292, 3, "J100, J200, J300")).toHaveLength(3);
    expect(await passe(292, 3, "J100, J200, J300")).toHaveLength(3);
    // Deux écarts ouverts pour ce rappel : une seule ligne au bandeau de l'accueil.
    const bandeau = (await openRecallAlerts(A.ctx, site)).filter((x) => x.label === "Jambon fictif");
    expect(bandeau).toHaveLength(1);
    // Même fiche rendue sous un autre identifiant : rien de nouveau, pas de doublon.
    expect(await passe(293, 4, "J100, J200, J300")).toHaveLength(3);
  });
  it("C01-292 : un rappel « à vérifier » devenu sûr rouvre un écart", async () => {
    const site = (await createEstablishment(A.ctx, { companyId: coA, name: "La Table" })).id;
    await recordTrace(
      A.ctx,
      {
        establishmentId: site,
        productLabel: "Rillettes fictives",
        brand: "Maison V",
        usage: "reception",
        lotNumber: "R100",
      },
      null,
    );
    const passe = async (lots: string[]) => {
      await runRecallWatch(now, {
        fetchImpl: fakeFetch([
          record({
            id: 294,
            numero_fiche: "2026-12-0294",
            libelle: "Rillettes fictives",
            marque_produit: "Maison V",
            identification_produits: lots,
          }),
        ]),
        force: true,
      });
      const { mine } = await recallOverview(A.ctx, site, { days: 365 });
      return mine.filter((x) => x.sourceId >= 292).map((x) => x.action!);
    };
    const [first] = await passe([]);
    expect(first!.title).toContain("(à vérifier)");
    await closeCorrectiveAction(A.ctx, first!.id, "Pas le même produit");
    expect(await passe([])).toHaveLength(1);
    const apres = await passe(["3760007777777$R100$$"]);
    expect(apres).toHaveLength(2);
    expect(apres[0]!.title).toContain("(probablement concerné)");
    expect(await passe(["3760007777777$R100$$"])).toHaveLength(2);
  });
  it("une fiche illisible n'arrête pas la lecture des suivantes, et la lecture se dit incomplète (C13-232)", async () => {
    await runRecallWatch(now, {
      fetchImpl: fakeFetch([
        null,
        record({ id: 9_001, date_de_fin_de_la_procedure_de_rappel: "2026-99-99" }),
        record({ id: 9_002, libelle: "Saumon fumé" }),
      ]),
      force: true,
    });
    const lues = await db.select({ id: schema.productRecalls.sourceId }).from(schema.productRecalls);
    expect(lues.map((r) => r.id)).toContain(9_002);
    expect((await recallOverview(A.ctx, est)).state?.lastError).toMatch(/2 fiches illisibles/);
  });

  it("note l'erreur sans rien casser quand la source est injoignable", async () => {
    const down = (async () => new Response("", { status: 503 })) as typeof fetch;
    const r = await runRecallWatch(now, { fetchImpl: down, force: true });
    expect(r.fetched).toBeNull();
    const [s] = await db.select().from(schema.contextSources).where(eq(schema.contextSources.source, "rappelconso"));
    expect(s?.lastError).toMatch(/503/);
  });
  it("accès arrêté : le rappel attend la réouverture, et l'équipe est alors prévenue (C16-162)", async () => {
    const bells = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "rappel_produit"))).filter(
        (n) => /Brie/.test(n.body ?? ""),
      );
    await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel: "Brie de Meaux", brand: "Laiterie Y", usage: "reception", lotNumber: "C3" },
      null,
    );
    const passe = () =>
      runRecallWatch(now, {
        fetchImpl: fakeFetch([
          record({ id: 9, libelle: "Brie de Meaux", marque_produit: "Laiterie Y", identification_produits: [] }),
        ]),
        force: true,
      });
    await accesArrete(A.ctx.organizationId, true);
    expect((await passe()).opened).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    expect(await bells()).toHaveLength(0);
    expect((await passe()).opened).toBe(1);
    expect((await bells()).length).toBeGreaterThan(0);
  });
});
