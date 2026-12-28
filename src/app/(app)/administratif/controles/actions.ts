"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { publicOrigin } from "@/lib/http/public-origin";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { saveActivity, type activitySchema } from "@/lib/services/administratif/administratif-activity";
import { createAdminShare, revokeAdminShare } from "@/lib/services/administratif/administratif-share";
import type { FormState } from "@/components/ui/action-form";
import type { z } from "zod";
import { asForm } from "@/lib/web/action-args";

export type GiveState = {
  status: "idle" | "success" | "error";
  message: string | null;
  id?: string;
  link?: string;
  qr?: string;
  until?: string;
};
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): { status: "error"; message: string } {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[administratif contrôles]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

/** Donne l'accès au dossier : QR code et lien montrés une seule fois, ou envoi par e-mail au contrôleur (bouton cliqué). */
export async function giveDossierAction(_p: GiveState, f: FormData): Promise<GiveState> {
  f = asForm(f);
  const s = await requirePage("compliance.view");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const byMail = str(f, "intent") === "email";
    const email = str(f, "email").trim();
    if (byMail && !email) return { status: "error", message: "Écrivez l'adresse e-mail du contrôleur." };
    try {
      const r = await createAdminShare(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        control: str(f, "control"),
        pieces: str(f, "pieces").split(","),
        period: { from: str(f, "from"), to: str(f, "to") },
        hours: Number(str(f, "hours")),
        consent: str(f, "consent") === "1",
        authorName: s.user.displayName || s.user.email,
        email: byMail ? email : null,
        origin: publicOrigin(await headers()),
      });
      if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
      revalidatePath("/administratif/controles", "layout");
      return {
        status: "success",
        message: r.emailed ? `Lien envoyé à ${email}.` : null,
        id: r.id,
        link: r.link,
        qr: await QRCode.toDataURL(r.link, { margin: 1, width: 400, errorCorrectionLevel: "M" }),
        until: r.until,
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function revokeDossierAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.view");
  try {
    await revokeAdminShare(s.ctx, str(f, "establishmentId"), str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/administratif/controles", "layout");
  return { status: "success", message: "Accès coupé : le lien ne fonctionne plus." };
}

export async function saveActivityAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    // Page ouverte depuis longtemps : seules les réponses changées par la personne partent, celles d'un collègue restent.
    const changed = ["kind", "terrace", "alcohol", "music", "cameras", "fryer", "hood", "gas"].filter(
      (k) => !f.has(`avant_${k}`) || str(f, k) !== str(f, `avant_${k}`),
    );
    await saveActivity(
      s.ctx,
      str(f, "establishmentId"),
      Object.fromEntries(changed.map((k) => [k, str(f, k)])) as z.input<typeof activitySchema>,
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/administratif", "layout");
  return { status: "success", message: "Activité enregistrée." };
}
