import { describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import { z } from "zod";
import { quietAction } from "@/lib/actions/quiet";
import { refusalState } from "@/lib/actions/form-error";
import { DomainError, NotFoundError } from "@/lib/errors";
import { PeriodClosedError } from "@/lib/services/finance/period-guard";
import { PermissionDeniedError } from "@/lib/auth/permissions";

describe("Actions sans retour : une ressource introuvable n'est pas une panne", () => {
  it("ressource introuvable (code « introuvable ») : aucune exception, une ligne de journal sans pile", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      quietAction("test", async () => {
        throw new NotFoundError("Charge introuvable.");
      }),
    ).resolves.toBeUndefined();
    await expect(
      quietAction("test", async () => {
        throw new DomainError("Produit introuvable.", { code: "introuvable" });
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[action:test] refusée : ressource introuvable");
    warn.mockRestore();
  });
  it("mois clôturé (code « mois_clos ») : refus attendu, sans exception", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      quietAction("test", async () => {
        throw new PeriodClosedError("Ce mois est clôturé.");
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[action:test] refusée : mois clôturé");
    warn.mockRestore();
  });
  it("le texte du message ne compte plus : une panne qui dit « introuvable » remonte (ARC-10)", async () => {
    await expect(
      quietAction("test", async () => {
        throw new Error("relation « x » introuvable");
      }),
    ).rejects.toThrow("introuvable");
  });
  it("les autres erreurs et les redirections passent", async () => {
    await expect(
      quietAction("test", async () => {
        throw new Error("Panne réelle");
      }),
    ).rejects.toThrow("Panne réelle");
    await expect(
      quietAction("test", async () => {
        redirect("/login");
      }),
    ).rejects.toThrow();
  });
});

describe("refusalState : refus attendu vers retour de formulaire", () => {
  it("erreur métier, permission et saisie invalide donnent un message ; une panne donne null", () => {
    expect(refusalState(new DomainError("Quantité invalide."))).toEqual({
      status: "error",
      message: "Quantité invalide.",
    });
    expect(refusalState(new PermissionDeniedError("establishment"))?.message).toBe("Accès refusé à cet établissement.");
    const zod = z.object({ n: z.number({ message: "Nombre attendu." }) }).safeParse({ n: "x" });
    expect(refusalState(zod.error)?.message).toBe("Nombre attendu.");
    expect(refusalState(new Error("connexion perdue"))).toBeNull();
  });
});
