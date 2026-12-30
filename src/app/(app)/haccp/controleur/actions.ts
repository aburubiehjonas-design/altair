"use server";
import { DomainError } from "@/lib/errors";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { createHaccpShare, revokeHaccpShare } from "@/lib/services/haccp/haccp-inspector-share";
import { publicOrigin } from "@/lib/http/public-origin";
import { todayParis } from "@/lib/web/scope";
import { headers } from "next/headers";
import { asForm } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

export type ShareFormState = {
  status: "idle" | "success" | "error";
  message: string | null;
  link?: string;
  qr?: string;
  until?: string;
};
function fail(e: unknown): ShareFormState {
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[haccp contrôleur]", e);
  return { status: "error", message: "Erreur technique : aucun accès n'a été créé. Réessayez dans un instant." };
}

/** Accès contrôleur HACCP : le lien (et son QR code) n'est montré qu'une fois, le jeton n'étant pas conservé. */
export async function createHaccpShareAction(_p: ShareFormState, f: FormData): Promise<ShareFormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<ShareFormState> => {
    try {
      const r = await createHaccpShare(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          from: str(f, "from"),
          to: str(f, "to"),
          hours: Number(str(f, "hours")),
          label: str(f, "label"),
          authorName: s.user.displayName || s.user.email,
        },
        todayParis(),
      );
      const link = `${publicOrigin(await headers())}/controle#jeton=${r.token}`;
      const qr = await QRCode.toDataURL(link, { margin: 1, width: 360, errorCorrectionLevel: "M" });
      revalidatePath("/haccp/controleur");
      return {
        status: "success",
        message: "Accès créé. Le lien ne sera plus affiché : faites scanner le QR code ou copiez le lien maintenant.",
        link,
        qr,
        until: r.expiresAt.toLocaleString("fr-FR", {
          timeZone: "Europe/Paris",
          dateStyle: "short",
          timeStyle: "short",
        }),
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function revokeHaccpShareAction(_p: ShareFormState, f: FormData): Promise<ShareFormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await revokeHaccpShare(s.ctx, str(f, "establishmentId"), str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/haccp/controleur");
  return { status: "success", message: "Accès coupé : le lien ne fonctionne plus." };
}
