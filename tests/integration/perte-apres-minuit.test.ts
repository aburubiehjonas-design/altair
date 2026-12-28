import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Produit créé après minuit, perte proposée à la date du service en cours, donc la veille (C21-285). Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Nuit");
  const co = await createCompany(A.ctx, { legalName: "Nuit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot de nuit" })).id;
});
afterEach(() => void vi.useRealTimers());
afterAll(() => pool.end());

const heure = (iso: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
const perte = (itemId: string, lossDate: string) =>
  recordLoss(A.ctx, {
    establishmentId: est,
    itemId,
    lossDate,
    quantity: "50",
    unit: "cl",
    reason: "peremption",
    comment: "",
  });

it("perte du service en cours : chiffrée au prix saisi après minuit ; une vraie date passée garde le prix d'alors", async () => {
  heure("2026-12-28T23:04:00Z"); // 0 h 04 à Paris, le 29
  const { id } = await createProduct(A.ctx, {
    name: "Crème de nuit",
    unit: "L",
    category: "food",
    catalogPriceHt: "4,20",
  });
  expect((await perte(id, "2026-12-28")).value).toBe("2.1000");
  // Avant le service en cours, le produit n'avait pas de prix : rien n'est inventé.
  expect((await perte(id, "2026-12-27")).value).toBeNull();
  // Le service est fini : la veille redevient une date passée.
  heure("2026-12-29T10:00:00Z");
  expect((await perte(id, "2026-12-28")).value).toBeNull();
});
