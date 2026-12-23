import { describe, expect, it } from "vitest";
import { authenticate, deposit, type DpaeCredentials, type DpaeSession } from "@/lib/integrations/dpae";

const cut = async () => {
  throw new Error("délai dépassé");
};

describe("URSSAF qui ne répond pas", () => {
  it("à la connexion : rien n'est parti, réessayer plus tard", async () => {
    await expect(authenticate({} as DpaeCredentials, cut)).rejects.toThrow(/réessayez dans quelques minutes/);
  });

  it("pendant le dépôt : la DPAE est peut-être partie, vérifier avant de la renvoyer", async () => {
    await expect(deposit({} as DpaeSession, new Uint8Array([1]), cut)).rejects.toThrow(/peut-être déjà partie/);
  });
});
