/**
 * Réseaux sociaux, lot 4 du Marketing complet (v0.699) : règles pures, sans base de données ni appel à Meta.
 * - `adaptCaption` : texte d'une publication recopiée vers un autre établissement (nom et quartier remplacés).
 * - `accountStats` / `compareAccounts` : comparaison de comptes Instagram publics (Business Discovery), en entiers.
 */
import { placerNom } from "@/lib/format/lieu";
import type { DiscoveredAccount } from "@/lib/social/meta";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Mot entier, casse ignorée (lettres accentuées comprises). */
function wordRe(s: string) {
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escape(s)}(?=$|[^\\p{L}\\p{N}])`, "giu");
}

export type Place = { name: string; place: string | null };

/**
 * Texte recopié : le nom de l'établissement d'origine devient celui de la cible, son quartier ou sa ville devient
 * celui de la cible (quand les deux sont connus et différents), y compris dans un mot-dièse simple (#Paris11 n'est
 * pas touché : seul « #NomExact » l'est). Rien d'autre n'est modifié : le texte reste à valider par la cible.
 */
export function adaptCaption(caption: string, from: Place, to: Place): string {
  // Un lien, une adresse e-mail ou un « @compte » ne se traduit pas : mis de côté d'abord, remis tel quel à la fin.
  const intact: string[] = [];
  let out = caption.replace(MORCEAU, (m) => (LIEN_OU_ADRESSE.test(m) ? `\u0001${intact.push(m) - 1}\u0001` : m));
  // Un mot remplacé est mis de côté jusqu'à la fin : « Brasserie de Lyon », nom de la cible, n'est pas relu comme la ville.
  const done: string[] = [];
  const keep = (v: string) => `\u0000${done.push(v) - 1}\u0000`;
  const swap = (
    a: string | null,
    b: string | null,
    skip: (before: string, found: string, after: string) => boolean,
  ) => {
    if (!a || !b || a.trim().toLowerCase() === b.trim().toLowerCase()) return;
    // « au Soleil », « du Soleil » : le nom « Le Soleil » sans son article, avec sa majuscule (« au soleil » est la terrasse).
    const m = /^(le|les)\s+(\S.*)$/iu.exec(a.trim());
    if (m)
      out = out.replace(
        new RegExp(
          `(^|[^\\p{L}\\p{N}])(${m[1]!.length === 2 ? "[Aa]u|[Dd]u" : "[Aa]ux|[Dd]es"})\\s+${escape(m[2]!)}(?=$|[^\\p{L}\\p{N}])`,
          "gu",
        ),
        (_m, pre: string, mot: string) =>
          `${pre}${{ a: "à", A: "À", d: "de", D: "De" }[mot[0] as "a" | "A" | "d" | "D"]} ${keep(b.trim())}`,
      );
    out = out.replace(wordRe(a.trim()), (found: string, pre: string, at: number, all: string) => {
      const word = found.slice(pre.length);
      // « #lyon » : le mot-dièse prend la ville seule, en un mot (« #Paris », pas « #Paris 11e »).
      if (/#[\p{L}\p{N}_\u0000]*$/u.test(all.slice(0, at + pre.length)))
        return `${pre}${keep(
          b
            .trim()
            .replace(DISTRICT, "")
            .replace(/[^\p{L}\p{N}]/gu, ""),
        )}`;
      return skip(all.slice(0, at + pre.length), word, all.slice(at + found.length))
        ? found
        : `${pre}${keep(b.trim())}`;
    });
    const tagA = `#${a.replace(/[^\p{L}\p{N}]/gu, "")}`,
      tagB = `#${b.replace(/[^\p{L}\p{N}]/gu, "")}`;
    if (tagA.length > 1 && tagB.length > 1) out = out.replace(wordRe(tagA), (_m, pre: string) => `${pre}${keep(tagB)}`);
  };
  // « la table est prête » n'est pas le restaurant « La Table » : un nom d'un seul mot se reconnaît à sa majuscule.
  const core = from.name.trim().replace(ARTICLE, "");
  swap(
    from.name,
    to.name,
    (_b, found) => !/\s/.test(core) && /^\p{Lu}/u.test(core) && /^\P{Lu}*$/u.test(found.replace(ARTICLE, "")),
  );
  // « Paris-Brest », « jambon de Paris », « Gare de Lyon » : un plat ou une station garde son nom dans l'autre ville.
  const fixed = (before: string, _f: string, after: string) =>
    /[\p{L}\p{N}]-$/u.test(before) ||
    /^-\p{L}/u.test(after) ||
    DISH_OF.test(before) ||
    STATION.test(before) ||
    /^\s+gare\s/iu.test(after);
  // « Lyon 2e arrondissement » vers une ville sans arrondissement : le mot part avec le numéro.
  if (from.place && to.place && DISTRICT.test(from.place.trim()) && !DISTRICT.test(to.place.trim()))
    out = out.replace(new RegExp(`(${escape(from.place.trim())})\\s+arrondissement(?![\\p{L}\\p{N}])`, "giu"), "$1");
  swap(from.place, to.place, fixed);
  // Fiche à « Paris 11e », texte qui dit « Paris » : la ville change aussi, sans garder l'arrondissement de l'ancienne.
  const city = (p: string | null) => p?.trim().replace(DISTRICT, "") || null;
  const a = city(from.place),
    b = city(to.place);
  if (a && b && a.toLowerCase() !== b.toLowerCase()) {
    out = out.replace(
      new RegExp(`(^|[^\\p{L}\\p{N}])(${escape(a)})${DISTRICT.source.slice(0, -1)}(?![\\p{L}\\p{N}])`, "giu"),
      "$1$2",
    );
    swap(a, to.place, fixed);
  }
  // « d'Allard », « qu'Allard » : l'élision suit le nouveau nom.
  out = out.replace(/(^|[^\p{L}\p{N}])(d|qu)['’](?=\u0000)/giu, "$1$2e ");
  for (const [i, v] of done.entries()) out = placerNom(out, `\u0000${i}\u0000`, v);
  return out.replace(/\u0001(\d+)\u0001/g, (m, i: string) => intact[Number(i)] ?? m);
}

/** Morceaux d'un texte où chercher un lien ou une adresse : un lien entier, sinon ce qui est entre deux séparateurs. */
const MORCEAU = /https?:\/\/\S+|www\.\S+|[^\s,;:()«»"<>]+/giu;
/** « https://… », « www.… », « contact@lyon.fr », « @compte », « chezpaul-lyon.fr/menu ». */
const LIEN_OU_ADRESSE =
  /:\/\/|^www\.|@|[\p{L}\p{N}]\.(?:(?:fr|com|net|org|eu|io|co|be|ch|lu|me|ly|gl|gle|bio|app|link|shop|info|paris|bzh|restaurant|menu)(?![\p{L}\p{N}])|(?:FR|COM|NET|ORG|EU)(?![\p{L}\p{N}])|\p{L}{2,12}\/)/u;

const ARTICLE = /^(?:(?:les?|la)\s+|l['’]\s*)/iu;
/** Arrondissement après la ville : « 11e », « 1er ». */
const DISTRICT = /\s+\d{1,2}\s?(?:er|e|ème)(?:\s+arrondissement)?$/iu;
/** « métro Paris Gare de Lyon », « gare de Lyon », « rue de Paris ». */
const STATION =
  /(?:^|[^\p{L}])(?:gare|m[eé]tro|rer|porte|rue|avenue|boulevard|cours|quai|route|faubourg)\s+(?:de\s+|d['’])?$/iu;

/** Spécialités qui portent le nom d'une ville. */
const DISH_OF =
  /(?:pains? d['’][eé]pices?|bergamotes?|socca|hu[iî]tres?|jambons?|champignons?|saucissons?|saucisses?|cervelas|rosettes?|quenelles?|moutardes?|nougats?|macarons?|b[eê]tises?|savons?|andouilles?|andouillettes?|tripes|rillettes|pralines?|calissons?|g[aâ]teaux?|haricots?|choux?|noix|brie|brioches?|canards?|volailles?|poulets?|[eé]chalotes?|ail|piments?|bouillabaisse)(?:\s+\p{L}+)?\s+d(?:e\s+|['’])$/iu;

export type AccountStats = {
  username: string;
  followers: number | null;
  posts: number | null;
  /** Moyennes arrondies sur les dernières publications (null sans publication lue). */
  avgLikes: number | null;
  avgComments: number | null;
  /** Publications par semaine sur la période couverte par les dernières publications, au dixième (texte « 2,5 »). */
  perWeek: string | null;
  /** Interactions moyennes pour 1 000 abonnés (entier), null sans abonnés connus. */
  engagementPerThousand: number | null;
  lastPostAt: string | null;
};

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export function accountStats(a: DiscoveredAccount): AccountStats {
  const likes = a.media.map((m) => m.likes).filter((v): v is number => v !== null);
  const comments = a.media.map((m) => m.comments).filter((v): v is number => v !== null);
  const avgLikes = avg(likes),
    avgComments = avg(comments);
  const times = a.media
    .map((m) => Date.parse(m.at))
    .filter(Number.isFinite)
    .sort((x, y) => y - x);
  let perWeek: string | null = null;
  if (times.length >= 2) {
    const days = Math.max(1, Math.round((times[0]! - times.at(-1)!) / 86_400_000));
    // Dixièmes en entiers : (n - 1) intervalles sur `days` jours, ramenés à 7 jours.
    const tenths = Math.round(((times.length - 1) * 70) / days);
    perWeek = `${Math.floor(tenths / 10)},${tenths % 10}`;
  }
  // Un compte peut cacher ses « j'aime » : compter zéro à la place le ferait passer pour un compte sans réaction (C04-165).
  const inter = avgLikes === null || avgComments === null ? null : avgLikes + avgComments;
  return {
    username: a.username,
    followers: a.followers,
    posts: a.posts,
    avgLikes,
    avgComments,
    perWeek,
    engagementPerThousand: inter !== null && a.followers ? Math.round((inter * 1000) / a.followers) : null,
    lastPostAt: times.length ? new Date(times[0]!).toISOString() : null,
  };
}

/**
 * Ce que montre la comparaison, en phrases simples : où le compte de l'établissement se place face aux autres
 * (abonnés, rythme de publication, interactions pour 1 000 abonnés). Aucune phrase quand une donnée manque.
 */
export function compareAccounts(own: AccountStats, others: AccountStats[]): string[] {
  const out: string[] = [];
  const known = others.filter((o) => o.followers !== null);
  if (own.followers !== null && known.length) {
    const ahead = known.filter((o) => o.followers! > own.followers!).length;
    out.push(
      ahead === 0
        ? "Vous avez le plus d'abonnés des comptes comparés."
        : `${ahead} compte${ahead > 1 ? "s ont" : " a"} plus d'abonnés que vous.`,
    );
  }
  const tenths = (s: string | null) => (s === null ? null : Number(s.replace(",", "")));
  const mine = tenths(own.perWeek);
  const faster = others.filter((o) => mine !== null && tenths(o.perWeek) !== null && tenths(o.perWeek)! > mine);
  const top = [...faster].sort((a, b) => tenths(b.perWeek)! - tenths(a.perWeek)!)[0];
  if (mine !== null && top)
    out.push(
      `${faster.map((o) => `@${o.username}`).join(", ")} publie${faster.length > 1 ? "nt" : ""} plus souvent que vous (${faster.length > 1 ? "jusqu'à " : ""}${top.perWeek} par semaine contre ${own.perWeek}).`,
    );
  const best = others
    .filter((o) => o.engagementPerThousand !== null)
    .sort((a, b) => b.engagementPerThousand! - a.engagementPerThousand!)[0];
  if (best && own.engagementPerThousand !== null && best.engagementPerThousand! > own.engagementPerThousand)
    out.push(
      `@${best.username} fait réagir davantage (${best.engagementPerThousand} interactions pour 1 000 abonnés, vous ${own.engagementPerThousand}) : regardez ses dernières publications.`,
    );
  return out;
}

/** Noms de comptes saisis (séparés par virgules, espaces ou retours) : sans @, minuscules, uniques, 5 au plus. */
export function parseUsernames(raw: string, own: string | null): { ok: string[]; bad: string[] } {
  const ok: string[] = [],
    bad: string[] = [];
  for (const t of raw.split(/[\s,;]+/)) {
    const page = t.trim().replace(/^(https?:\/\/)?((www|m)\.)?instagram\.com\//i, "");
    const lien = page !== t.trim();
    const u = page
      .replace(/^(?:stories|_u)\//i, "")
      .replace(/^[@(«"“]+/, "")
      .replace(/[/?#].*$/, "")
      // « @resto1. » en fin de phrase : un compte ne finit jamais par un point.
      .replace(/[.)»"”]+$/, "")
      .toLowerCase();
    // Lien d'une publication : « p » devenait le compte comparé (C04-497).
    if (lien && /^(?:p|reels?|tv|explore|share|accounts|direct)$/.test(u)) {
      bad.push(t.trim());
      continue;
    }
    // « resto1 et resto2 » : le mot de liaison n'est pas un compte (« @et » en reste un).
    if (!u || /^(?:et|&|\+)$/i.test(t)) continue;
    if (!/^[a-z0-9._]{1,30}$/.test(u)) bad.push(t.trim());
    else if (u !== own?.toLowerCase() && !ok.includes(u)) ok.push(u);
  }
  return { ok, bad };
}
export const COMPETITORS_MAX = 5;
