import { readAppFileToken } from "@/lib/pwa/app-file-link";
import { createFileReadSession, logout } from "@/lib/services/core/auth";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { ESTABLISHMENT_COOKIE } from "@/lib/web/establishment-choice";
import { requestIp } from "@/lib/web/request-ip";

export const dynamic = "force-dynamic";

const page = (title: string, body: string, status: number) =>
  new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f0e6;color:#13213f;font:16px/1.5 -apple-system,system-ui,sans-serif;text-align:center;padding:24px}h1{font-size:20px;margin:0 0 8px}p{margin:0 auto;max-width:340px;color:#4b5468}</style></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
      },
    },
  );

const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Refus expliqué par la route du fichier (« Trop d'enregistrements… », « Inventaire pas encore validé… ») : une phrase, pas une
 * page. Sans elle, l'application disait « pas ouvert à votre compte » à quelqu'un qui en avait le droit (HACCP, tour 180).
 */
const REFUS_EXPLIQUES = [400, 409, 413, 422];
async function motif(res: Response): Promise<string | null> {
  if (!REFUS_EXPLIQUES.includes(res.status) || !(res.headers.get("content-type") ?? "").startsWith("text/plain"))
    return null;
  const texte = (await res.text()).trim();
  return texte && texte.length <= 600 ? escapeHtml(texte.replace(/([^.!?])$/, "$1.")) : null;
}

/** En-têtes du fichier repris tels quels ; jamais de témoin (Set-Cookie) ni d'autre en-tête de la page lue. */
const KEPT = ["content-type", "content-disposition", "content-length", "last-modified", "x-content-type-options"];

/**
 * Fichier ALTAIR ouvert dans le navigateur du téléphone depuis une application des stores (v0.590, audit des applis
 * AP-01/AP-02). Le navigateur n'a pas la session de l'application : le jeton signé (5 minutes, src/lib/pwa/app-file-link.ts)
 * fixe la personne, l'organisation et l'adresse exacte du fichier. Le serveur lit ce fichier pour elle, avec une session
 * de quelques instants qui ne quitte jamais le serveur : les droits, le restaurant choisi et le journal des
 * téléchargements sont ceux de la route du fichier, comme dans le navigateur. Une page (connexion, refus) n'est jamais
 * renvoyée : seul un fichier l'est.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const p = readAppFileToken((await params).token);
  if (!p) return page("Lien expiré", "Touchez de nouveau le fichier dans l'application ALTAIR.", 410);
  const ip = requestIp(req);
  const sessionToken = await createFileReadSession(p.u, p.o, { ip, userAgent: null });
  let cleaned = false;
  const clean = async () => {
    if (cleaned) return;
    cleaned = true;
    await logout(sessionToken).catch(() => undefined);
  };
  try {
    const cookie = [`${SESSION_COOKIE}=${sessionToken}`, ...(p.e ? [`${ESTABLISHMENT_COOKIE}=${p.e}`] : [])].join("; ");
    const res = await fetch(`http://127.0.0.1:${process.env.PORT || "3000"}${p.p}`, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      headers: {
        cookie,
        "user-agent": "ALTAIR-fichier",
        ...(ip ? { "x-forwarded-for": ip } : {}),
        "x-forwarded-proto": "https",
      },
    });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !res.body || type.startsWith("text/html")) {
      const raison = await motif(res).catch(() => null);
      if (!res.bodyUsed) await res.body?.cancel().catch(() => undefined);
      await clean();
      if (raison) return page("Fichier non préparé", `${raison} Revenez dans l'application ALTAIR.`, res.status);
      // Panne et non refus : le fichier existe toujours.
      if (res.status >= 500)
        return page("Fichier indisponible", "ALTAIR n'a pas pu lire ce fichier. Réessayez dans un instant.", 503);
      return page(
        "Fichier indisponible",
        res.status === 404
          ? "Ce fichier n'existe plus."
          : "Ce fichier n'est pas ouvert à votre compte, ou n'existe plus. Revenez dans l'application ALTAIR.",
        res.status === 404 ? 404 : 403,
      );
    }
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    });
    for (const k of KEPT) {
      const v = res.headers.get(k);
      if (v) headers.set(k, v);
    }
    const body = res.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        flush: () => clean(),
      }),
    );
    // Au cas où le navigateur abandonne la lecture : la session expire de toute façon en 2 minutes.
    setTimeout(() => void clean(), 2 * 60_000).unref?.();
    return new Response(body, { status: 200, headers });
  } catch {
    await clean();
    return page("Fichier indisponible", "ALTAIR n'a pas pu préparer ce fichier. Réessayez dans un instant.", 502);
  }
}
