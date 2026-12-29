/**
 * Lecture du compte du restaurant sur le site du Club des restaurants (« Le Piano du Club »).
 *
 * Le Club ne publie ni API documentée ni export (vérifié le 15/12/2026). Son site (application web) s'appuie sur son propre
 * service de données, relevé le 16/12/2026 sur le compte d'un restaurant, avec le porteur connecté :
 *   - POST https://pianoduclub-api.groupe-paris.com/api/utilisateur/login  { email, pwd } → { token }
 *   - GET  /api/reservations?typeReservation=planning|annulations&page=N&rowsPerPage=N  (Authorization: Bearer <token>)
 *       → { blocs, reservations: [{ idReservation, dateReservation, heureReservation, service, agence, reference,
 *           pax, free, statut (OPTION | RESERVATION | MODIFICATION | ANNULATION), dateMaj, montant, confirmation, pdf, … }] }
 *   - GET  /api/reservation/download?idReservation=<id>&typeDocument=pdf  → fiche PDF du groupe (octets du fichier). Le site
 *       la demande en « blob » avec l'en-tête Accept d'axios (« application/json, text/plain, *\/* ») et seulement si
 *       `pdf` vaut vrai sur la ligne (relu dans son code public le 19/12/2026). Demander « Accept: application/json » seul
 *       faisait refuser la fiche (correctif v0.629.3 : menu, infos, TVA et lien PDF restaient vides).
 * Les noms de champs viennent du code public du site ; leur format exact (dates, montants) n'a pas été lu (aucun appel direct
 * fait depuis la session de vérification) : la lecture est donc tolérante et toute ligne illisible est écartée avec son motif.
 *
 * Choix du porteur (carte du 15/12/2026) : pas d'e-mail, rien à changer pour le Club. LECTURE SEULE : seules les trois adresses
 * ci-dessus sont appelées (liste fermée, testée) ; jamais « /confirm » (bouton OK), « /pointage », « /upload » ni règlement.
 * Rythme : toutes les 15 minutes au plus. Transport fictif : ALTAIR_CLUB_TRANSPORT=mock (tests et CI seulement).
 */
import { appelExterne } from "@/lib/http/appel-externe";
import type { ClubGroupInput } from "@/lib/groups/club";
import { parseClubAmount, parseClubDate, parseClubService, parseClubTime } from "@/lib/groups/club";

export interface ClubCredentials {
  login: string;
  password: string;
}
export interface ClubReadResult {
  groups: ClubGroupInput[];
  pdfs: { externalRef: string; name: string; bytes: Uint8Array }[];
  skipped?: { ref: string; reason: string }[];
  /** Groupes sans fiche après cette lecture, avec le motif (affiché sur la page du groupe). */
  pdfMissing?: Record<string, string>;
}

/** Motif quand la ligne du Club indique qu'aucune fiche n'est déposée (son site affiche « Document PDF absent »). */
export const CLUB_PDF_ABSENT =
  "Le Club n'a pas encore déposé la fiche PDF de ce groupe (sur son site, cliquer le statut affiche « Document PDF absent »).";
export interface ClubReader {
  read(creds: ClubCredentials): Promise<ClubReadResult>;
}

export class ClubReadError extends Error {}
/** Identifiant ou mot de passe refusé : rien à voir avec une panne du site. */
export class ClubLoginError extends ClubReadError {}

export const CLUB_PROVIDER = "club_groupes";
export const CLUB_API = "https://pianoduclub-api.groupe-paris.com";
/** Délai minimal entre deux lectures automatiques d'un même compte. */
export const CLUB_SYNC_MINUTES = 15;
/** Seules adresses appelées (lecture seule). Toute autre est refusée avant l'envoi. */
export const CLUB_ALLOWED_PATHS = ["/api/utilisateur/login", "/api/reservations", "/api/reservation/download"] as const;
const PAGE_SIZE = 200;
const MAX_PAGES = 10;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_PDFS_PER_READ = 40;
const TIMEOUT_MS = 30_000;

export const clubMock = (env: NodeJS.ProcessEnv = process.env) =>
  env.ALTAIR_CLUB_TRANSPORT === "mock" && env.NODE_ENV !== "production";

/** Motif pour lequel la lecture ne peut pas se faire, ou null si elle est possible. */
export function clubUnavailableReason(_env: NodeJS.ProcessEnv = process.env): string | null {
  return null;
}

/** Réponse HTTP minimale (injectable dans les tests). */
export interface ClubResponse {
  status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
  headers: { get(name: string): string | null };
}
export type ClubFetch = (
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
) => Promise<ClubResponse>;

/** Vérifie qu'une adresse fait partie de la liste fermée des lectures permises. */
export function assertAllowedClubUrl(url: string): void {
  const u = new URL(url);
  if (u.origin !== CLUB_API || !(CLUB_ALLOWED_PATHS as readonly string[]).includes(u.pathname))
    throw new ClubReadError(`Adresse du Club non permise : ${u.pathname}`);
}

const str = (v: unknown): string | null =>
  typeof v === "string" ? v.trim() || null : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
const int = (v: unknown): number | null => {
  const s = str(v);
  return s !== null && /^\d{1,4}$/.test(s) ? Number(s) : null;
};
/** Montant du Club en chaîne décimale. Un nombre JSON est relu par son écriture décimale (jamais de calcul flottant). */
function amount(v: unknown): string | null {
  if (typeof v === "number")
    return Number.isFinite(v) && v >= 0
      ? parseClubAmount(String(v).includes("e") ? null : String(v).replace(".", ","))
      : null;
  return parseClubAmount(str(v));
}
/** Date ISO (« 2027-01-19 », « 2027-01-19T00:00:00 ») ou écrite comme à l'écran (« 19-Jan-2027 », « 15/12/26 »). */
function day(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  if (/T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime())
      ? null
      : new Intl.DateTimeFormat("en-CA", {
          timeZone: "Europe/Paris",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(d);
  }
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return iso ? parseClubDate(iso[1]) : parseClubDate(s);
}

/** Heure : « 11:45 », « 11:45:00 », « 1970-01-01T11:45:00 » (heure locale) ou instant avec fuseau (Z, +01:00) → heure de Paris. */
export function clubTime(s: string | null): string | null {
  if (!s) return null;
  if (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(d);
  }
  const m = /(?:T|^)(\d{1,2})[:hH](\d{2})/.exec(s);
  return parseClubTime(m ? `${m[1]}:${m[2]}` : s);
}

/** Une réservation du Club → format pivot ALTAIR, ou le motif de rejet. */
export function mapClubReservation(
  r: Record<string, unknown>,
  cancelledList = false,
): { group: ClubGroupInput } | { ref: string; reason: string } {
  const id = str(r.idReservation);
  const ref = id ?? str(r.reference) ?? "?";
  if (!id) return { ref, reason: "Référence de réservation absente" };
  const d = day(r.dateReservation);
  if (!d) return { ref, reason: "Date illisible" };
  const time = clubTime(str(r.heureReservation));
  if (!time) return { ref, reason: "Heure illisible" };
  const pax = int(r.pax ?? r.nbPax);
  if (pax === null) return { ref, reason: "Nombre de personnes illisible" };
  const statut = (str(r.statut) ?? "").toUpperCase();
  const state =
    cancelledList || statut.startsWith("ANNUL") ? "annulee" : statut.startsWith("OPTION") ? "option" : "confirmee";
  return {
    group: {
      externalRef: id,
      day: d,
      time,
      service: parseClubService(str(r.service), time),
      state,
      toValidate: r.confirmation === false,
      pax,
      freePax: Math.min(int(r.free ?? r.nbFree) ?? 0, pax),
      agency: str(r.agence) ?? "",
      groupName: str(r.reference) ?? "",
      totalTtc: amount(r.montant ?? r.montantTotal),
      sourceUpdatedOn: day(r.dateMaj),
      changeNote: statut === "MODIFICATION" ? "Modification annoncée par le Club" : null,
    },
  };
}

const MUET = "Le site du Club ne répond pas pour le moment.";
const fige = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

async function readJson(res: ClubResponse, what: string): Promise<unknown> {
  if (res.status === 401 || res.status === 403)
    throw new ClubLoginError("Le Club refuse l'identifiant ou le mot de passe : reliez de nouveau le compte.");
  if (res.status < 200 || res.status >= 300)
    throw new ClubReadError(`Le site du Club ne répond pas (${what}, code ${res.status}).`);
  try {
    return await res.json();
  } catch (e) {
    if (fige(e)) throw new ClubReadError(MUET);
    throw new ClubReadError(`Réponse du Club illisible (${what}).`);
  }
}

const defaultFetch: ClubFetch = async (url, init) => {
  try {
    // Le délai couvre aussi la lecture de la réponse (C12-109).
    return await appelExterne(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
  } catch {
    throw new ClubReadError(MUET);
  }
};

const isPdfAt = (b: Uint8Array, i: number) =>
  b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46;

/**
 * Octets d'une fiche PDF reçue du Club, ou null. Accepte le fichier brut (« %PDF » dans les 1 024 premiers octets, comme
 * les lecteurs PDF), ou le même fichier envoyé en base64, seul ou dans un JSON (« "JVBERi… " », { file | data | content }).
 */
export function clubPdfBytes(raw: Uint8Array): Uint8Array | null {
  if (raw.byteLength === 0 || raw.byteLength > MAX_PDF_BYTES * 2) return null;
  for (let i = 0; i <= Math.min(1024, raw.byteLength - 4); i++)
    if (isPdfAt(raw, i)) return raw.byteLength - i > MAX_PDF_BYTES ? null : raw.subarray(i);
  let text = new TextDecoder().decode(raw).trim();
  try {
    const j = JSON.parse(text) as unknown;
    const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
    const v = typeof j === "string" ? j : (o.file ?? o.data ?? o.content ?? o.pdf);
    if (typeof v === "string") text = v.trim();
  } catch {
    /* pas du JSON : base64 brut éventuel */
  }
  text = text.replace(/^data:application\/pdf;base64,/, "").replace(/\s+/g, "");
  if (!/^JVBER[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const bytes = new Uint8Array(Buffer.from(text, "base64"));
  return bytes.byteLength <= MAX_PDF_BYTES && isPdfAt(bytes, 0) ? bytes : null;
}

/** Lecteur réel : connexion, planning (pages), annulations, fiches PDF des groupes nouveaux ou mis à jour. */
export function liveClubReader(
  fetcher: ClubFetch = defaultFetch,
  opts: { wantPdf?: (ref: string, updatedOn: string | null) => boolean } = {},
): ClubReader {
  const call = async (path: string, init: Parameters<ClubFetch>[1]) => {
    const url = `${CLUB_API}${path}`;
    assertAllowedClubUrl(url);
    // En-têtes du site du Club lui-même ; ceux de l'appel (Accept de la fiche PDF) l'emportent.
    return fetcher(url, {
      ...init,
      headers: {
        Accept: "application/json",
        Pragma: "no-cache",
        "Cache-Control": "no-store,no-cache",
        ...init.headers,
        VersionFront: "1.2",
      },
    });
  };
  return {
    async read(creds) {
      const login = await readJson(
        await call("/api/utilisateur/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: creds.login, pwd: creds.password }),
        }),
        "connexion",
      );
      const token = str((login as { token?: unknown })?.token);
      if (!token)
        throw new ClubLoginError("Le Club n'a pas ouvert de session : vérifiez l'identifiant et le mot de passe.");
      const auth = { Authorization: `Bearer ${token}` };
      const groups: ClubGroupInput[] = [];
      const skipped: { ref: string; reason: string }[] = [];
      // Le Club dit, ligne par ligne, s'il a déposé une fiche PDF (`pdf: false` : rien à télécharger pour l'instant).
      const noPdf = new Set<string>();
      for (const type of ["planning", "annulations"] as const) {
        for (let page = 1; page <= MAX_PAGES; page++) {
          const q = new URLSearchParams({ typeReservation: type, rowsPerPage: String(PAGE_SIZE), page: String(page) });
          const data = await readJson(await call(`/api/reservations?${q}`, { method: "GET", headers: auth }), type);
          const rows = (data as { reservations?: unknown })?.reservations;
          if (!Array.isArray(rows))
            throw new ClubReadError(`Format de réponse du Club inattendu (${type}) : la lecture doit être adaptée.`);
          for (const r of rows) {
            if (!r || typeof r !== "object") continue;
            const m = mapClubReservation(r as Record<string, unknown>, type === "annulations");
            if ("group" in m) {
              groups.push(m.group);
              if ((r as { pdf?: unknown }).pdf === false) noPdf.add(m.group.externalRef);
            } else skipped.push(m);
          }
          if (rows.length < PAGE_SIZE) break;
        }
      }
      // Une même réservation peut figurer dans les deux listes : l'annulation l'emporte.
      const byRef = new Map<string, ClubGroupInput>();
      for (const g of groups) {
        const cur = byRef.get(g.externalRef);
        if (!cur || g.state === "annulee") byRef.set(g.externalRef, g);
      }
      const pdfs: ClubReadResult["pdfs"] = [];
      const pdfMissing: Record<string, string> = {};
      const wanted = [...byRef.values()].filter(
        (x) => x.state !== "annulee" && (opts.wantPdf?.(x.externalRef, x.sourceUpdatedOn ?? null) ?? false),
      );
      for (const g of wanted) if (noPdf.has(g.externalRef)) pdfMissing[g.externalRef] = CLUB_PDF_ABSENT;
      for (const g of wanted.filter((x) => !noPdf.has(x.externalRef)).slice(0, MAX_PDFS_PER_READ)) {
        const q = new URLSearchParams({ idReservation: g.externalRef, typeDocument: "pdf" });
        const res = await call(`/api/reservation/download?${q}`, {
          method: "GET",
          headers: { ...auth, Accept: "application/pdf, application/octet-stream, application/json, text/plain, */*" },
        });
        if (res.status !== 200) {
          const reason = `Fiche PDF refusée par le Club (code ${res.status})`;
          skipped.push({ ref: g.externalRef, reason });
          pdfMissing[g.externalRef] = reason;
          continue;
        }
        const recu = await res.arrayBuffer().catch(() => {
          throw new ClubReadError(MUET);
        });
        const buf = clubPdfBytes(new Uint8Array(recu));
        if (!buf) {
          skipped.push({ ref: g.externalRef, reason: "Fiche PDF du Club illisible" });
          pdfMissing[g.externalRef] = "Fiche PDF reçue du Club mais illisible (ce n'est pas un PDF).";
          continue;
        }
        pdfs.push({
          externalRef: g.externalRef,
          name: `${[g.day, g.agency, g.groupName].filter(Boolean).join(" - ").slice(0, 150)}.pdf`,
          bytes: buf,
        });
      }
      return { groups: [...byRef.values()], pdfs, skipped, pdfMissing };
    },
  };
}

/** Exemple fictif pour les tests et la CI (aucune donnée réelle du Club). */
const MOCK: ClubReadResult = {
  groups: [
    {
      externalRef: "DEMO-1",
      day: "2027-01-19",
      time: "12:00",
      service: "dejeuner",
      state: "confirmee",
      toValidate: true,
      pax: 37,
      freePax: 1,
      agency: "Voyages Exemple",
      groupName: "Groupe Bêta",
      totalTtc: "1080.00",
      sourceUpdatedOn: "2026-12-15",
    },
    {
      externalRef: "DEMO-2",
      day: "2027-04-28",
      time: "12:30",
      service: "dejeuner",
      state: "option",
      pax: 30,
      agency: "Cars Fictifs",
      groupName: "Club Gamma",
    },
  ],
  pdfs: [],
};

export function clubReader(
  env: NodeJS.ProcessEnv = process.env,
  opts?: Parameters<typeof liveClubReader>[1],
): ClubReader {
  if (clubMock(env)) return { read: async () => structuredClone(MOCK) };
  return liveClubReader(defaultFetch, opts);
}
