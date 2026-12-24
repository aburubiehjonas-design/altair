"use server";
import { ZodError } from "zod";
import { requestMeta } from "@/lib/auth/session";
import { HaccpError } from "@/lib/haccp/errors";
import { signVisit } from "@/lib/services/haccp/pest-control";
import { asForm, asText } from "@/lib/web/action-args";

export type TechState = { status: "idle" | "success" | "error"; message: string | null };

export async function signVisitAction(token: string, _p: TechState, f: FormData): Promise<TechState> {
  f = asForm(f);
  token = asText(token);
  if (typeof token !== "string" || token.length > 80)
    return { status: "error", message: "Ce lien ne fonctionne pas : demandez-en un nouveau au restaurant." };
  // Page sans compte : l'envoi répété est reconnu par `signVisit` (même lien, même signature), pas par une clé de compte.
  const s = (k: string) => String(f.get(k) ?? "");
  try {
    const meta = await requestMeta();
    const r = await signVisit(
      token,
      {
        technicianName: s("technicianName"),
        activity: s("activity"),
        pests: f.getAll("pests").map(String),
        findings: s("findings"),
        actions: s("actions"),
        recommendations: s("recommendations"),
        products: s("products"),
        signature: s("signature"),
      },
      { ip: meta.ip ?? null },
    );
    return { status: "success", message: `Merci : votre passage chez ${r.establishmentName} est enregistré et signé.` };
  } catch (e) {
    if (e instanceof HaccpError) return { status: "error", message: e.message };
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].join(" · ") };
    console.error("[nuisibles signature]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
}
