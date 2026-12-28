import { readForm } from "@/lib/web/read-form";
import { routeSession, requestMeta } from "@/lib/auth/session";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { signatureDocument, type Locator } from "@/lib/services/team/signatures-signataire";

/** Le document à signer (ou l'exemplaire signé), demandé en POST pour que le jeton n'apparaisse jamais dans une URL. */
export async function POST(req: Request) {
  const f = await readForm(req);
  if (!f)
    return new Response("Requête invalide.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const token = String(f.get("token") ?? ""),
    id = String(f.get("id") ?? "");
  let loc: Locator;
  if (token) loc = { token };
  else {
    const s = await routeSession();
    if (!s?.ctx) return new Response("Session expirée : reconnectez-vous.", { status: 401 });
    loc = { ctx: s.ctx, id };
  }
  try {
    const { bytes, fileName } = await signatureDocument(loc, await requestMeta());
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${f.get("dl") === "1" ? "attachment" : "inline"}; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (e) {
    if (e instanceof SignatureError)
      return new Response(e.message, { status: 410, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    throw e;
  }
}
