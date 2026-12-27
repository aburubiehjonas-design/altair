import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";
import { makeTenant, resetTestDatabase } from "./helpers";

// Appli HACCP, tour 148 : la douchette écrit tout le code du carton dans « N° de lot » ou dans la recherche.
const CARTON = "01130176204220001727011510L4502B";
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot douchette");
  const co = await createCompany(A.ctx, { legalName: "Lots SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("le lot seul est enregistré, et se retrouve en tapant le lot ou en scannant le carton", async () => {
  await recordTrace(
    A.ctx,
    { establishmentId: est, productLabel: "Crème", usage: "reception", lotNumber: CARTON },
    null,
  );
  for (const q of ["L4502B", CARTON]) {
    const r = await searchLot(A.ctx, [est], q);
    expect(r.query).toBe("L4502B");
    expect(r.labels).toHaveLength(1);
  }
});
