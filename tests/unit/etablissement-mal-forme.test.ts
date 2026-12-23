import { describe, expect, it } from "vitest";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import type { DB } from "@/lib/db/pool";

/**
 * Chantier sécurité v0.864 : un identifiant d'établissement vide ou mal formé (champ oublié, requête fabriquée)
 * partait jusqu'à PostgreSQL (« invalid input syntax for type uuid ») et donnait une erreur 500. C'est un refus.
 */
const ctx = {
  organizationId: "510a743d-bef4-4799-bb22-0b8bde6480b2",
  establishmentIds: null,
} as unknown as AccessContext;
const noDb = new Proxy(
  {},
  {
    get() {
      throw new Error("la base ne doit pas être interrogée");
    },
  },
) as unknown as DB;

describe("requireEstablishment : identifiant mal formé", () => {
  for (const bad of ["", "[object Object]", "[object FormData]", "1; drop table x", "77a222ff-e1bc-40f8-ad65"]) {
    it(`refuse ${JSON.stringify(bad)} sans interroger la base`, async () => {
      await expect(requireEstablishment(ctx, bad, noDb)).rejects.toBeInstanceOf(PermissionDeniedError);
    });
  }
  it("refuse une valeur qui n'est pas du texte", async () => {
    await expect(requireEstablishment(ctx, { id: 1 } as unknown as string, noDb)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});
