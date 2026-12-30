import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { ClockError } from "@/lib/services/team/clock-commun";
import { punchPhone, punchPhoneOffline } from "@/lib/services/team/clock-telephone";
import { punchQr } from "@/lib/services/team/clock-qr";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { parseJson, readLimitedText } from "@/lib/http/limited-body";
import { asText } from "@/lib/web/action-args";
import type { EnvoiGarde, EnvoiPointage } from "../types";

/** 20 pointages gardés au plus, avec leur signature. */
const MAX_BODY = 2_000_000;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const signature = (v: unknown) => {
  const b64 = typeof v === "string" && v.startsWith("data:image/png;base64,") ? v.slice(22) : "";
  return b64 && b64.length <= 82_000 ? Buffer.from(b64, "base64") : null;
};
const champs = (v: Record<string, unknown>) => ({
  establishmentId: asText(v.establishmentId),
  kind: asText(v.kind) as ClockKind,
  position: (v.position ?? null) as { lat: number; lng: number; accuracy: number } | null,
});
const refus = (e: unknown) => e instanceof ClockError || e instanceof PermissionDeniedError || e instanceof ZodError;
const changed = () => {
  revalidatePath("/moi/pointer");
  revalidatePath("/mon-planning/pointer");
  revalidatePath("/pointeuse", "layout");
};

/** Pointage direct, ou après avoir scanné le QR code de la borne (`token`). */
async function pointer(ctx: AccessContext, body: Record<string, unknown>, qr: boolean): Promise<EnvoiPointage> {
  try {
    const { position, ...geste } = champs(body);
    const sign = signature(body.signature);
    const r = qr
      ? await punchQr(ctx, { ...geste, token: asText(body.token) }, new Date(), undefined, sign)
      : await punchPhone(ctx, { ...geste, position }, new Date(), undefined, sign);
    changed();
    return {
      ok: true,
      message: `${r.firstName}, pointage « ${CLOCK_KIND_LABEL[r.kind]} » enregistré à ${r.time.replace(":", " h ")}.`,
    };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, message: "Pointage invalide : rechargez la page." };
    if (refus(e)) return { ok: false, message: (e as Error).message };
    console.error("[pointage téléphone]", e);
    return {
      ok: false,
      message: "ALTAIR a eu un problème : rien n'a été enregistré. Pointez sur la borne.",
      panne: true,
    };
  }
}

/**
 * Pointages gardés sans réseau (PERF-17, v0.643) : « à valider » par un responsable. Rend les pointages acceptés
 * (doublons compris) et le motif de chaque refus ; une panne d'ALTAIR laisse le pointage sur le téléphone.
 */
async function file(ctx: AccessContext, items: unknown, maintenant: unknown): Promise<EnvoiGarde> {
  // Heure du téléphone à l'envoi, comparée à celle d'ALTAIR. Absente d'une page ouverte avant cette version.
  const heure = Date.parse(asText(maintenant));
  const ecartMs = Number.isNaN(heure) ? 0 : Date.now() - heure;
  const done: string[] = [];
  const rejected: EnvoiGarde["rejected"] = [];
  for (const raw of (Array.isArray(items) ? items : []).slice(0, 20)) {
    if (!raw || typeof raw !== "object") continue;
    const it = raw as Record<string, unknown>;
    try {
      await punchPhoneOffline(
        ctx,
        { ...champs(it), at: asText(it.at), ecartMs },
        new Date(),
        undefined,
        signature(it.signature),
      );
      done.push(String(it.id));
    } catch (e) {
      if (!refus(e)) {
        console.error("[pointage téléphone gardé]", e);
        break; // les suivants attendent : l'ordre arrivée, pause, départ est conservé
      }
      rejected.push({
        id: String(it.id),
        message: e instanceof ZodError ? "Pointage invalide." : (e as Error).message,
      });
    }
  }
  if (done.length) changed();
  return { done, rejected };
}

/**
 * Pointage depuis le téléphone du salarié (v0.894). Une route plutôt que des actions serveur : une demande restée en
 * suspens (4G faible, Wi-Fi sans internet) est abandonnée et n'empêche plus l'envoi suivant. 401 : session expirée.
 * Corps en JSON exigé : un formulaire d'un autre site ne peut pas en envoyer.
 */
export async function POST(req: Request) {
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return json({ error: "format" }, 415);
  const s = await routeSession();
  if (!s?.ctx || !s.org) return json({ error: "session" }, 401);
  if (!hasPermission(s.ctx, "self.view")) return json({ error: "droit" }, 403);
  const text = await readLimitedText(req, MAX_BODY);
  if (text === null) return json({ error: "taille" }, 413);
  const raw = parseJson(text);
  if (!raw || typeof raw !== "object") return json({ error: "format" }, 400);
  const body = raw as Record<string, unknown>;
  // Page restée ouverte alors qu'un autre compte s'est connecté : rien n'est envoyé, le pointage attend son salarié.
  if (asText(body.userId) !== s.user.id) return json({ error: "session" }, 401);
  if (body.demande === "pointer") return json(await pointer(s.ctx, body, false));
  if (body.demande === "qr") return json(await pointer(s.ctx, body, true));
  if (body.demande === "file") return json(await file(s.ctx, body.items, body.maintenant));
  return json({ error: "demande" }, 400);
}
