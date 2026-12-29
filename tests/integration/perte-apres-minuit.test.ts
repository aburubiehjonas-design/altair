import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { aLaDate } from "../aides/horloge";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Perte déclarée après minuit, datée de la soirée en cours, d'un produit dont le prix vient d'être entré. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Minuit");
  const co = await createCompany(A.ctx, { legalName: "Minuit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Minuit Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

const lose = (itemId: string, lossDate: string) =>
  recordLoss(A.ctx, { establishmentId: est, itemId, lossDate, quantity: "50", unit: "cl", reason: "peremption" });

it("chiffre la perte de la soirée, pas celle d'un jour plus ancien", async () => {
  onTestFinished(aLaDate("2026-12-29T00:05:00+01:00"));
  const p = await createProduct(A.ctx, { name: "Crème de nuit", unit: "L", category: "food", catalogPriceHt: "4,20" });
  expect((await lose(p.id, "2026-12-28")).value).toBe("2.1000");
  expect((await lose(p.id, "2026-12-27")).value).toBeNull();
});

it("en journée, la veille reste sans prix quand il n'était pas encore connu", async () => {
  onTestFinished(aLaDate("2026-12-29T10:00:00+01:00"));
  const p = await createProduct(A.ctx, { name: "Crème du matin", unit: "L", category: "food", catalogPriceHt: "4,20" });
  expect((await lose(p.id, "2026-12-28")).value).toBeNull();
});
