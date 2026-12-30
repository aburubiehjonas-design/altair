"use server";
import { DomainError } from "@/lib/errors";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { savePmsCcpAnswers, savePmsFamilies, savePmsSettings, validatePms } from "@/lib/services/haccp/haccp-pms";
import { parseFamilyAnswers } from "@/lib/haccp/ccp";
import { casesChangees, champsInchanges } from "@/lib/web/saisie-fusion";
import { asForm } from "@/lib/web/action-args";

export type PmsFormState = { status: "idle" | "success" | "error"; message: string | null };
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): PmsFormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[haccp pms]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

/** Réglages du plan : responsable, activité, eau, déchets. */
export async function savePmsSettingsAction(_p: PmsFormState, f: FormData): Promise<PmsFormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    const input = {
      establishmentId: str(f, "establishmentId"),
      responsibleName: str(f, "responsibleName"),
      onSite: str(f, "onSite"),
      takeaway: str(f, "takeaway"),
      delivery: str(f, "delivery"),
      waterSource: str(f, "waterSource"),
      waterNote: str(f, "waterNote"),
      wasteNote: str(f, "wasteNote"),
    } as Parameters<typeof savePmsSettings>[1];
    await savePmsSettings(s.ctx, input, undefined, champsInchanges(f));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/haccp/pms");
  return { status: "success", message: "Réglages enregistrés : le plan est à jour." };
}

/** Validation du plan tel qu'il est affiché. */
export async function validatePmsAction(_p: PmsFormState, f: FormData): Promise<PmsFormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<PmsFormState> => {
    try {
      const r = await validatePms(s.ctx, str(f, "establishmentId"), s.user.displayName || s.user.email, {
        vu: str(f, "empreinte") || null,
      });
      revalidatePath("/haccp/pms");
      return {
        status: "success",
        message: r.missing
          ? `Plan validé (version ${r.version}). Des actions correctives restent à traiter.`
          : `Plan validé (version ${r.version}).`,
      };
    } catch (e) {
      // Plan changé ou complété par un collègue : la page montre sa version, avec le motif du refus.
      revalidatePath("/haccp/pms");
      return fail(e);
    }
  });
}

/** HX-06 : familles de production retenues (cases cochées ; aucune = déduites des réglages). */
export async function savePmsFamiliesAction(_p: PmsFormState, f: FormData): Promise<PmsFormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  // Les cases se recochent seules : le dire, sinon on croit que rien n'est enregistré (C07-255).
  let message = "Familles enregistrées.";
  try {
    const { deduites } = await savePmsFamilies(
      s.ctx,
      { establishmentId: str(f, "establishmentId"), families: f.getAll("family").map(String) },
      undefined,
      casesChangees(f, "family"),
    );
    if (deduites) message = "Aucune case cochée : les familles suivent de nouveau vos réglages.";
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/haccp/pms");
  return { status: "success", message };
}

/** HX-06 : réponses à l'arbre de décision CCP d'une famille (case cochée = oui). */
export async function savePmsCcpAction(_p: PmsFormState, f: FormData): Promise<PmsFormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    const family = str(f, "family");
    await savePmsCcpAnswers(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        family,
        answers: parseFamilyAnswers(family, (n) => f.get(n) === "on"),
      },
      undefined,
      champsInchanges(f),
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/haccp/pms");
  return { status: "success", message: "Réponses enregistrées : le plan est à jour." };
}
