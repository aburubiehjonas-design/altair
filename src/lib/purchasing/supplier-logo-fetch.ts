/**
 * Logo d'un fournisseur trouvé sur son propre site (v0.216, demande du porteur : « mettre les logos de tous les fournisseurs
 * directement ») : le domaine de l'e-mail de commande (« commandes@metro.fr » → metro.fr) donne le site ; on lit l'icône que
 * le fournisseur y publie lui-même (apple-touch-icon, icône PNG déclarée dans la page d'accueil, /apple-touch-icon.png).
 * Seul l'en-tête public du site est lu, aucun autre logiciel n'est consulté. Messageries grand public (gmail.com, orange.fr…)
 * ignorées : leur logo n'est pas celui du fournisseur. Accès depuis la production à vérifier (INTEGRATION_REGISTRY
 * « site_fournisseur_logo ») ; sans réponse, les initiales restent et le logo peut toujours être déposé à la main.
 */
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

export const PUBLIC_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "hotmail.fr",
  "outlook.com",
  "outlook.fr",
  "live.com",
  "live.fr",
  "msn.com",
  "yahoo.com",
  "yahoo.fr",
  "icloud.com",
  "me.com",
  "aol.com",
  "orange.fr",
  "wanadoo.fr",
  "free.fr",
  "sfr.fr",
  "neuf.fr",
  "laposte.net",
  "bbox.fr",
  "gmx.fr",
  "gmx.com",
  "protonmail.com",
  "proton.me",
  "numericable.fr",
  "club-internet.fr",
  "aliceadsl.fr",
  "noos.fr",
  "voila.fr",
]);

/** Domaine du site d'après les e-mails du fournisseur (le plus fréquent, hors messageries grand public), ou null. */
export function siteDomainFromEmails(emails: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const e of emails) {
    const d = e
      .trim()
      .toLowerCase()
      .split("@")[1]
      ?.replace(/^(mail|email|smtp|commandes?)\./, "");
    if (!d || PUBLIC_MAIL_DOMAINS.has(d) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) continue;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Adresses d'icônes déclarées dans la page d'accueil, de la plus grande à la plus petite (PNG/JPEG seulement). */
export function iconCandidates(html: string, base: string): string[] {
  const out: { href: string; score: number }[] = [];
  for (const m of html.slice(0, 200_000).matchAll(/<link\b[^<>]*>/gi)) {
    const tag = m[0];
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    const href = /\bhref\s*=\s*["']?([^"' >]+)/i.exec(tag)?.[1];
    if (!href || !/\bicon\b|apple-touch-icon/.test(rel)) continue;
    if (/\.(svg|ico)(\?|$)/i.test(href) || /image\/(svg|x-icon|vnd\.microsoft)/i.test(tag)) continue;
    const size = Number(/\bsizes\s*=\s*["']?(\d+)x\d+/i.exec(tag)?.[1] ?? 0);
    let url: URL;
    try {
      url = new URL(href.replace(/&amp;/g, "&"), base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    out.push({ href: url.toString(), score: (rel.includes("apple-touch-icon") ? 1000 : 0) + size });
  }
  // Image de partage de la page (og:image) : souvent le logo chez les petits fournisseurs, essayée après les icônes.
  for (const m of html.slice(0, 200_000).matchAll(/<meta\b[^<>]*>/gi)) {
    const tag = m[0];
    if (!/\b(property|name)\s*=\s*["']?(og:image|twitter:image)\b/i.test(tag)) continue;
    const content = /\bcontent\s*=\s*["']?([^"' >]+)/i.exec(tag)?.[1];
    if (!content || /\.svg(\?|$)/i.test(content)) continue;
    try {
      const url = new URL(content.replace(/&amp;/g, "&"), base);
      if (url.protocol === "https:") out.push({ href: url.toString(), score: -1 });
    } catch {
      /* adresse illisible */
    }
  }
  return [...new Set(out.sort((a, b) => b.score - a.score).map((o) => o.href))];
}

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^192\.0\.0\./,
  /^198\.1[89]\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^22[4-9]\./,
  /^2[3-5]\d\./,
];
/** Seule plage IPv6 d'Internet : 2000::/3, sans les adresses d'exemple ni celles qui enveloppent une IPv4 (6to4, Teredo). */
const isPublicV6 = (a: string) => /^[23][0-9a-f]{3}:/i.test(a) && !/^(2002:|2001:(0{0,4}:|0?db8:))/i.test(a);
const isPublicAddress = (a: string) =>
  isIP(a) === 4 ? !PRIVATE_V4.some((r) => r.test(a)) : isIP(a) === 6 && isPublicV6(a);

/**
 * Adresses publiques de l'hôte, ou [] si l'une d'elles est interne (le serveur ne doit pas être utilisé pour joindre son propre
 * réseau). La connexion se fait ensuite sur l'adresse vérifiée (pinnedGet) : un DNS qui changerait de réponse entre la
 * vérification et la connexion ne mène pas ailleurs (audit sécurité S-16).
 */
export async function publicAddresses(
  host: string,
  resolve: (h: string) => Promise<string[]> = async (h) => (await lookup(h, { all: true })).map((a) => a.address),
): Promise<string[]> {
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || isIP(host)) return [];
  try {
    const addrs = await resolve(host);
    return addrs.length > 0 && addrs.every(isPublicAddress) ? addrs : [];
  } catch {
    return [];
  }
}

/** Refuse toute adresse interne (voir publicAddresses). */
export async function isPublicHost(host: string, resolve?: (h: string) => Promise<string[]>): Promise<boolean> {
  return (await publicAddresses(host, resolve)).length > 0;
}

/**
 * GET https sans suivre de redirection, connecté à l'adresse IP vérifiée publique (le certificat reste contrôlé pour le nom
 * d'hôte). Lève une erreur si l'hôte n'a pas d'adresse publique.
 */
export async function pinnedGet(url: string, init: RequestInit): Promise<Response> {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new Error("https seulement");
  const [address] = await publicAddresses(u.hostname);
  if (!address) throw new Error("adresse refusée");
  const family = isIP(address);
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        servername: u.hostname,
        port: u.port ? Number(u.port) : 443,
        path: `${u.pathname}${u.search}`,
        method: "GET",
        headers,
        signal: init.signal ?? undefined,
        lookup: ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) =>
          o?.all ? cb(null, [{ address, family }]) : cb(null, address, family)) as never,
      },
      (res) => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers))
          if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(", ") : String(v));
        const status = res.statusCode ?? 502;
        const empty = status === 204 || status === 304 || (status >= 300 && status < 400);
        if (empty) res.resume();
        resolve(
          new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, headers: h }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const MAX_HTML = 512 * 1024;
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max) return null;
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

/** GET https en suivant au plus 3 redirections, chaque hôte vérifié public. */
async function safeGet(
  url: string,
  fetcher: Fetcher,
  max: number,
  hostOk: (h: string) => Promise<boolean>,
): Promise<{ bytes: Uint8Array; url: string; type: string } | null> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(current);
    if (u.protocol !== "https:" || !(await hostOk(u.hostname))) return null;
    const res = await fetcher(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ALTAIR-logo-fournisseur/1.0)",
        Accept: "text/html,image/avif,image/webp,image/png,image/*;q=0.9,*/*;q=0.8",
        "Accept-Language": "fr-FR,fr;q=0.9",
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return null;
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok) return null;
    const bytes = await readCapped(res, max);
    return bytes ? { bytes, url: current, type: res.headers.get("content-type") ?? "" } : null;
  }
  return null;
}

/**
 * Cherche le logo publié par le fournisseur sur son site. Renvoie les octets d'une image PNG/JPEG/WebP d'au plus `maxBytes`,
 * contrôlée ensuite par `sniffImage` à l'enregistrement, ou null.
 */
export async function fetchSiteLogo(
  domain: string,
  opts: {
    fetcher?: Fetcher;
    hostOk?: (h: string) => Promise<boolean>;
    maxBytes: number;
    accept: (b: Uint8Array) => boolean;
  },
): Promise<Uint8Array | null> {
  const fetcher = opts.fetcher ?? pinnedGet;
  const hostOk = opts.hostOk ?? ((h) => isPublicHost(h));
  const tried = new Set<string>();
  for (const home of [`https://www.${domain}/`, `https://${domain}/`]) {
    const page = await safeGet(home, fetcher, MAX_HTML, hostOk).catch(() => null);
    const candidates = page ? iconCandidates(new TextDecoder().decode(page.bytes), page.url) : [];
    for (const f of ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/favicon.png"])
      candidates.push(new URL(f, page?.url ?? home).toString());
    for (const c of candidates.slice(0, 7)) {
      if (tried.has(c)) continue;
      tried.add(c);
      const img = await safeGet(c, fetcher, opts.maxBytes, hostOk).catch(() => null);
      if (img && img.bytes.length >= 200 && opts.accept(img.bytes)) return img.bytes;
    }
    if (page) break;
  }
  return null;
}
