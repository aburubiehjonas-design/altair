import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { closeCorrectiveAction, reportCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { receptionChoices } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour46");
  const co = await createCompany(A.ctx, { legalName: "Tour46 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tour46 Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C01-099 : plus de 50 fournisseurs écrits à la main, tous proposés aux livraisons suivantes", async () => {
  const noms = Array.from({ length: 60 }, (_, i) => `Fournisseur fictif ${String(i + 1).padStart(2, "0")}`);
  const fin = Date.now() - 3_600_000;
  for (const [i, supplierName] of noms.entries())
    await createReceptionControl(
      A.ctx,
      {
        establishmentId: est,
        supplierId: null,
        supplierName,
        goods: ["sec"],
        decision: "accepte",
        declaredConform: true,
      },
      new Date(fin - i * 60_000),
    );
  const { otherSuppliers } = await receptionChoices(A.ctx);
  expect(noms.filter((n) => !otherSuppliers.includes(n))).toEqual([]);
});

it("C01-286 : une action corrective au plein des 1 000 caractères garde sa fin", async () => {
  const id = await reportCorrectiveAction(A.ctx, { establishmentId: est, title: "Essai fictif", detail: null });
  // 1 000 caractères dans le champ, dont un retour à la ligne que le navigateur envoie sur deux.
  const texte = `Produits triés\n${"tri fait ".repeat(120)}`.slice(0, 996) + " FIN";
  await closeCorrectiveAction(A.ctx, id, { immediateAction: "jetes", actionTaken: texte.replace("\n", "\r\n") });
  const r = await pool.query("SELECT action_taken AS a FROM haccp_corrective_actions WHERE id = $1", [id]);
  expect(r.rows[0].a).toBe(`Produits jetés : ${texte}`);
});
