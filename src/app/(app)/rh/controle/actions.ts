"use server";
import { DomainError } from "@/lib/errors";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { createRhShare, revokeRhShare } from "@/lib/services/team/rh-inspection";
import { publicOrigin } from "@/lib/http/public-origin";
import { asForm } from "@/lib/web/action-args";

export type RhShareState = {
  status: "idle" | "success" | "error";
  message: string | null;
  link?: string;
  qr?: string;
  until?: string;
};
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): RhShareState {
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[rh contrôle]", e);
  return { status: "error", message: "Erreur technique : aucun lien n'a été créé. Réessayez dans un instant." };
}

/** Lien contrôleur (et QR code) montré une seule fois : le jeton n'est pas conservé. */
export async function createRhShareAction(_p: RhShareState, f: FormData): Promise<RhShareState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<RhShareState> => {
    try {
      const r = await createRhShare(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        inspector: str(f, "inspector"),
        from: str(f, "from"),
        to: str(f, "to"),
        hours: Number(str(f, "hours")),
        label: str(f, "label"),
        authorName: s.user.displayName || s.user.email,
      });
      const link = `${publicOrigin(await headers())}/controle#jeton=${r.token}`;
      const qr = await QRCode.toDataURL(link, { margin: 1, width: 360, errorCorrectionLevel: "M" });
      revalidatePath("/rh/controle");
      return {
        status: "success",
        message: "Lien créé. Copiez-le ou faites scanner le QR code maintenant : il ne sera plus affiché.",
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

export async function revokeRhShareAction(_p: RhShareState, f: FormData): Promise<RhShareState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await revokeRhShare(s.ctx, str(f, "establishmentId"), str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/rh/controle");
  return { status: "success", message: "Lien coupé : il ne fonctionne plus." };
}
