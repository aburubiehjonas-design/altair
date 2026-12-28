/**
 * Imports proposés puis refusés (tours 243 et 244, CMD-382 et CMD-383) : la personne d'un seul restaurant ne retire pas
 * les anciens prix du groupe, et sans le droit des stocks personne ne crée de produit. L'écran le dit avant l'envoi.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/menus/importer/actions", () => ({}));

import { RecipeImport } from "@/app/(app)/menus/importer/recipe-import";
import type { AccessContext } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { suppliersFromWorkbook, type CatalogueFile } from "@/lib/imports/supplier-file";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { importCatalogue, previewCatalogue } from "@/lib/services/purchasing/supplier-import";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let unRestaurant: AccessContext;
let fichier: CatalogueFile;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Imports");
  const co = await createCompany(A.ctx, { legalName: "Imports SAS" });
  const bar = await createEstablishment(A.ctx, { companyId: co.id, name: "Bar" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Cantine" });
  unRestaurant = { ...A.ctx, establishmentIds: [bar.id] };
  const suppliers = suppliersFromWorkbook([
    {
      name: "Fournisseurs",
      rows: [
        ["Identifiant Fournisseur", "Nom du fournisseur"],
        ["f1", "Boisson - Cave Exemple"],
      ],
    },
    {
      name: "Profils",
      rows: [
        ["Identifiant Fournisseur", "Nom du fournisseur", "Identifiant du profil", "Nom du profil"],
        ["f1", "Boisson - Cave Exemple", "p1", "Cave"],
      ],
    },
  ])!;
  fichier = {
    suppliers,
    articles: [{ supplierKey: suppliers[0]!.key, name: "Sirop", unit: "L", ref: "S1", unitPriceHt: "3" }],
  } as unknown as CatalogueFile;
});
afterAll(() => pool.end());

describe("Import d'un catalogue par la personne d'un seul restaurant", () => {
  it("passe sans remplacer, et reste refusé si on demande de retirer les anciens prix", async () => {
    expect(await coversAllEstablishments(unRestaurant)).toBe(false);
    const o = { effectiveDate: "2026-12-28", fileName: "f.xlsx" };
    await expect(importCatalogue(unRestaurant, fichier, { ...o, replace: true })).rejects.toThrow();
    expect(await importCatalogue(unRestaurant, fichier, o)).toMatchObject({ suppliersCreated: 1, offers: 1 });
  });
});

describe("Sans le droit des stocks", () => {
  it("le fichier d'articles est refusé dès la lecture, la liste des fournisseurs passe", async () => {
    const acheteur = {
      ...A.ctx,
      role: "staff",
      permissions: new Set(["purchases.view", "purchases.manage"]),
    } as AccessContext;
    await expect(previewCatalogue(acheteur, fichier)).rejects.toThrow(/contient des articles/);
    expect((await previewCatalogue(acheteur, { ...fichier, articles: [] })).suppliers).toHaveLength(1);
  });

  it("l'import de fiches ne propose pas de créer les produits manquants", () => {
    const html = (oui: boolean) => renderToStaticMarkup(<RecipeImport canCreateProducts={oui} />);
    expect(html(true)).toContain("Créer les produits");
    expect(html(false)).not.toContain("Créer les produits");
    expect(html(false)).toContain("data-creation-produits-refusee");
  });
});
