import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder } from "@/lib/services/purchasing/orders";
import {
  createReceptionControl,
  receptionProblemText,
  type ReceptionInput,
} from "@/lib/services/haccp/haccp-livraisons";
import {
  getReceptionControl,
  listReceptionControls,
  receptionLinesFor,
} from "@/lib/services/haccp/haccp-livraisons-lecture";
import { closeExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { haccpHistory } from "@/lib/services/haccp/haccp-history";
import { receptionBlocks } from "@/lib/services/haccp/haccp-dossier-registres";
import { addDays } from "@/lib/finance";
import { serviceDay } from "@/lib/haccp/service-time";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ routeSession: async () => ({ ctx: A.ctx }) }));

/** Tour 52 : corriger un contrôle à réception ne perd rien et prévient d'un nouveau problème (C01-293 à 295). */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, supplier: string, item: string;
const CA = schema.haccpCorrectiveActions;
const gaps = (open = true) =>
  db
    .select()
    .from(CA)
    .where(and(eq(CA.establishmentId, est), eq(CA.source, "reception"), open ? isNull(CA.closedAt) : undefined));
const base = (x: Partial<ReceptionInput> = {}): ReceptionInput => ({
  establishmentId: est,
  supplierId: supplier,
  decision: "accepte",
  ...x,
});
const fix = (replacesId: string) => ({ replacesId, correctionReason: "erreur de saisie" });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Correction");
  const co = await createCompany(A.ctx, { legalName: "Correction SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Correction Paris" })).id;
  supplier = (await createSupplier(A.ctx, { name: "Crémier fictif" })).id;
  item = (await createProduct(A.ctx, { name: "Yaourt fictif", unit: "pièce", category: "food" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C01-293 : une correction garde ce que l'écran ne montre pas", () => {
  it("la commande et le camion restent sur la version corrigée", async () => {
    const po = (
      await createOrder(A.ctx, { establishmentId: est, supplierId: supplier, expectedDate: addDays(todayParis(), 1) })
    ).id;
    const a = await createReceptionControl(
      A.ctx,
      base({
        purchaseOrderId: po,
        vehicleClean: true,
        truckTemperature: "3",
        lines: [{ itemId: item, label: "Yaourt fictif", category: "laitier", temperature: "4" }],
      }),
    );
    const line = { itemId: item, label: "Yaourt fictif", category: "laitier" as const, temperature: "5" };
    const b = await createReceptionControl(A.ctx, base({ ...fix(a.id), vehicleClean: null, lines: [line] }));
    expect([b.purchaseOrderId, b.vehicleClean, Number(b.truckTemperature)]).toEqual([po, true, 3]);
    // Autre fournisseur : la livraison n'est plus celle de cette commande.
    const other = (await createSupplier(A.ctx, { name: "Primeur fictif" })).id;
    const c = await createReceptionControl(A.ctx, base({ ...fix(b.id), supplierId: other, lines: [line] }));
    expect(c.purchaseOrderId).toBeNull();
  });
  it("problème déclaré sur une commande, sans aucune ligne : la correction passe", async () => {
    const po = (
      await createOrder(A.ctx, { establishmentId: est, supplierId: supplier, expectedDate: addDays(todayParis(), 1) })
    ).id;
    const nc = {
      declaredConform: false,
      problem: "Carton ouvert",
      decision: "accepte_reserve" as const,
      correctiveAction: "Carton isolé, avoir demandé",
    };
    const a = await createReceptionControl(A.ctx, base({ ...nc, purchaseOrderId: po }));
    const b = await createReceptionControl(A.ctx, base({ ...nc, ...fix(a.id), problem: "Deux cartons ouverts" }));
    expect([b.purchaseOrderId, b.problem]).toEqual([po, "Deux cartons ouverts"]);
  });
  it("camion noté sale : la correction ne devient pas conforme en silence", async () => {
    const a = await createReceptionControl(
      A.ctx,
      base({
        goods: ["sec"],
        vehicleClean: false,
        decision: "accepte_reserve",
        correctiveAction: "Livreur prévenu, cartons essuyés",
      }),
    );
    await expect(createReceptionControl(A.ctx, base({ goods: ["sec"], ...fix(a.id) }))).rejects.toThrow(/camion/);
  });
  it("un lot déjà écoulé ne réapparaît pas dans les dates limites", async () => {
    const L = schema.stockExpiryLots;
    const line = {
      itemId: item,
      label: "Yaourt fictif",
      category: "laitier" as const,
      temperature: "4",
      dlc: addDays(todayParis(), 9),
      quantity: "10",
      lotNumber: "Y100",
    };
    const open = () =>
      db
        .select()
        .from(L)
        .where(and(eq(L.itemId, item), isNull(L.closedAt)));
    const a = await createReceptionControl(A.ctx, base({ lines: [line] }));
    const [lot] = await open();
    await closeExpiryLot(A.ctx, lot!.id, "ecoule");
    const b = await createReceptionControl(A.ctx, base({ ...fix(a.id), lines: [{ ...line, lotNumber: "Y101" }] }));
    expect(await open()).toHaveLength(0);
    expect((await getReceptionControl(A.ctx, b.id)).lines[0]!.stockLotId).toBe(lot!.id);
  });
});

describe("C01-295 : un problème trouvé en corrigeant prévient", () => {
  it("nouvel écart pour un nouveau problème, aucun pour le même", async () => {
    const n0 = (await gaps(false)).length;
    const nc = {
      goods: ["frais" as const],
      declaredConform: false,
      problem: "Carton mouillé",
      decision: "accepte_reserve" as const,
      correctiveAction: "Carton isolé, avoir demandé",
    };
    const a = await createReceptionControl(A.ctx, base({ ...nc, temperatures: { frais: "3" } }));
    const mine = async () => (await gaps(false)).filter((g) => g.sourceId === a.id);
    expect(await mine()).toHaveLength(1);
    await closeCorrectiveAction(A.ctx, (await mine())[0]!.id, "Carton rendu au livreur, avoir reçu");
    // Même problème, texte retouché : rien de nouveau.
    const b = await createReceptionControl(
      A.ctx,
      base({ ...nc, ...fix(a.id), problem: "Carton très mouillé", temperatures: { frais: "3" } }),
    );
    expect(await gaps(false)).toHaveLength(n0 + 1);
    // La vraie température était 12 °C : l'écart clos parlait du carton.
    const c = await createReceptionControl(A.ctx, base({ ...nc, ...fix(b.id), temperatures: { frais: "12" } }));
    const opened = (await gaps()).filter((g) => g.sourceId === c.id);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.detail).toMatch(/température trop élevée/);
    await createReceptionControl(A.ctx, base({ ...nc, ...fix(c.id), temperatures: { frais: "13" } }));
    expect(await gaps(false)).toHaveLength(n0 + 2);
  });
  it("corrigé conforme par un salarié puis de nouveau non conforme : un seul écart ouvert", async () => {
    const staff = { ...A.ctx, role: "staff" as const };
    const n0 = (await gaps(false)).length;
    const hot = {
      goods: ["frais" as const],
      temperatures: { frais: "9" },
      decision: "refuse" as const,
      correctiveAction: "Repris par le livreur, avoir demandé",
    };
    const a = await createReceptionControl(staff, base(hot));
    const b = await createReceptionControl(
      staff,
      base({ goods: ["frais"], temperatures: { frais: "3" }, ...fix(a.id) }),
    );
    expect(b.conform).toBe(true);
    await createReceptionControl(staff, base({ ...hot, ...fix(b.id) }));
    expect(await gaps(false)).toHaveLength(n0 + 1);
  });

  it("deux livraisons du même fournisseur refusées pour le même motif : deux alertes (C16-209)", async () => {
    const { userId } = await makeTenant("Chef réception");
    await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role: "director" });
    const refused = base({
      goods: ["frais"],
      temperatures: { frais: "12" },
      decision: "refuse",
      correctiveAction: "Rendu au livreur",
    });
    await createReceptionControl(A.ctx, refused);
    await createReceptionControl(A.ctx, refused);
    const N = schema.notifications;
    const got = await db
      .select()
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.userId, userId), eq(N.kind, "ecart_ouvert")));
    expect(got).toHaveLength(2);
  });
});

describe("C01-327 : un contrôle non conforme dit pourquoi, à l'historique comme au dossier", () => {
  it("température, emballage, camion et texte de l'équipe", async () => {
    const c = await createReceptionControl(
      A.ctx,
      base({
        decision: "refuse",
        vehicleClean: false,
        declaredConform: false,
        problem: "carton mouillé",
        correctiveAction: "Colis repris par le livreur",
        lines: [
          { label: "Bœuf fictif", category: "viande", temperature: "9.5" },
          { label: "Lait fictif", category: "laitier", temperature: "3", packagingOk: false },
          { label: "Beurre fictif", category: "laitier", temperature: "3" },
        ],
      }),
    );
    const today = todayParis();
    const period = { from: addDays(today, -1), to: today };
    const row = (await haccpHistory(A.ctx, [est], "receptions", period)).find((r) => r.id === c.id)!;
    expect(row.problem).toMatch(/^Bœuf fictif \(9,5 °C pour \d+(,\d)? °C au plus\) ; Lait fictif \(emballage abîmé\)/);
    expect(row.problem).toContain("camion sale ; carton mouillé");
    expect(row.problem).not.toContain("Beurre");
    expect(row.action).toBe("Colis repris par le livreur");
    const receptionDetails = await receptionLinesFor(await listReceptionControls(A.ctx, [est], period));
    const dossier = JSON.stringify(receptionBlocks({ receptionDetails } as Parameters<typeof receptionBlocks>[0]));
    expect(dossier).toContain("NON CONFORME (9,5 °C pour ");
    expect(dossier).toContain("NON CONFORME (emballage abîmé)");
  });

  it("la température déjà écrite par l'équipe n'est pas répétée", () => {
    const line = { label: "Surgelés", temperature: "-9.5", tempMax: "-18", dlc: null, conform: false };
    const c = { receivedAt: new Date(), vehicleClean: true, problem: "Température surgelés : −9,5 °C" };
    expect(receptionProblemText(c, [{ ...line, packagingOk: true, labelOk: true }])).toBe(c.problem);
    expect(receptionProblemText(c, [{ ...line, packagingOk: false, labelOk: true }])).toBe(
      `Surgelés (emballage abîmé) ; ${c.problem}`,
    );
  });

  it("un contrôle conforme n'a pas de problème", async () => {
    const c = await createReceptionControl(
      A.ctx,
      base({ lines: [{ label: "Beurre fictif", category: "laitier", temperature: "3" }] }),
    );
    const today = todayParis();
    const rows = await haccpHistory(A.ctx, [est], "receptions", { from: addDays(today, -1), to: today });
    expect(rows.find((r) => r.id === c.id)!.problem).toBeNull();
  });
});

it("C01-372 : l'export dit qu'un contrôle en remplace un autre, sans identifiant interne", async () => {
  const { GET } = await import("@/app/(app)/haccp/receptions/export/route");
  const a = await createReceptionControl(A.ctx, base({ goods: ["sec"], declaredConform: true, lines: [] }));
  await createReceptionControl(A.ctx, base({ ...fix(a.id), goods: ["sec"], declaredConform: true, lines: [] }));
  // Journée HACCP : jusqu'à 4 h, un contrôle compte pour la veille.
  const day = serviceDay(new Date());
  const res = await GET(new Request(`http://localhost/haccp/receptions/export?p=perso&from=${day}&to=${day}&e=${est}`));
  const body = await res.text();
  const [head, ...lines] = body.split("\r\n");
  expect(head!.endsWith(";Remplace un contrôle annulé")).toBe(true);
  expect(lines.some((l) => l.endsWith(";oui"))).toBe(true);
  // C01-400 : la note du produit a sa colonne, sans décaler les suivantes.
  expect(head!.split(";").indexOf("Note du produit")).toBe(head!.split(";").indexOf("Produit conforme") + 1);
  expect(lines[0]!.split(";")).toHaveLength(head!.split(";").length);
  expect(body).not.toContain(a.id);
});
