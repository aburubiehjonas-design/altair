import pg from "pg";

/**
 * Pause après chaque ligne réservée dans une transaction : deux gestes lancés ensemble prennent chacun leur première fiche avant
 * de demander la seconde. Si leurs ordres se croisent, PostgreSQL arrête l'un des deux à coup sûr (« deadlock detected »), au
 * lieu d'une fois sur mille. À n'activer que le temps de l'essai.
 */
let pause = 0;
const orig = pg.Client.prototype.query as (...a: unknown[]) => unknown;
const RESERVE = /^\s*(update|delete|insert)\b|\bfor (no key update|update|key share|share)\b|pg_advisory_xact_lock/i;
pg.Client.prototype.query = function (this: object, ...a: unknown[]) {
  const r = orig.apply(this, a);
  const texte = typeof a[0] === "string" ? a[0] : ((a[0] as { text?: string })?.text ?? "");
  if (!pause || !RESERVE.test(texte) || !(r instanceof Promise)) return r;
  return r.then((x) => new Promise((ok) => setTimeout(() => ok(x), pause)));
} as never;

/**
 * Lance ces gestes ensemble, au ralenti. Rend les messages des gestes arrêtés, cause comprise. `ecart` : retard du second geste,
 * quand le croisement ne se produit qu'une fois le premier engagé.
 */
export async function ensembleAuRalenti(gestes: (() => Promise<unknown>)[], ecart = 0, ms = 250): Promise<string[]> {
  pause = ms;
  try {
    const suites = await Promise.allSettled(
      gestes.map((g, i) => new Promise((ok) => setTimeout(ok, i * ecart)).then(g)),
    );
    return suites.flatMap((s) => {
      if (s.status === "fulfilled") return [];
      const e = s.reason as Error & { cause?: Error };
      return [e.cause?.message ?? e.message];
    });
  } finally {
    pause = 0;
  }
}
