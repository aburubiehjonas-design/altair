import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight, ChevronDown } from "lucide-react";
import { AltairMark } from "@/components/brand/logo";
import { COMING_SOON, MODULES } from "@/lib/site/catalog";
import { CATEGORIES, PRICES_CHECKED_LABEL, UNIT_LABEL, lowestRef } from "@/lib/site/competitors";
import { computeSavings, formatEuros } from "@/lib/site/savings";
import { SiteIcon } from "./icons";
import { delay } from "./parts";

/** Scènes du site public : grandes compositions animées, rendues côté serveur (le mouvement est en CSS). */

/** Les modules en orbite autour du cœur ALTAIR : en service (couleur) et « Bientôt » (estompés). */
export function EcosystemOrbit() {
  const live = MODULES.map((m) => ({
    name: m.name,
    color: m.color,
    icon: m.icon,
    href: `/decouvrir/modules/${m.slug}`,
  }));
  return (
    <div className="relative mx-auto mt-14 max-w-5xl">
      <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
        {live.map((m, i) => (
          <Link
            key={m.name}
            href={m.href}
            className="st-chip st-glass st-bob transition-transform hover:scale-105"
            style={{ "--c": m.color, "--d": `${i * -1.1}s` } as React.CSSProperties}
            data-reveal="scale"
          >
            <b>
              <SiteIcon name={m.icon} className="h-3.5 w-3.5" />
            </b>
            {m.name}
          </Link>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2" data-reveal="fade" style={delay(300)}>
        {COMING_SOON.slice(0, 6).map((c) => (
          <span key={c.name} className="rounded-full border border-white/12 px-3 py-1 text-xs text-white/55">
            {c.name} · bientôt
          </span>
        ))}
      </div>
    </div>
  );
}

/** « Pourquoi continuer à payer autant de logiciels ? » : les abonnements s'empilent à gauche, ALTAIR reste à 0 € à droite. */
export function StackCompare() {
  const employees = 10;
  const rows = CATEGORIES.map((c) => ({ c, ref: lowestRef(c) }));
  const result = computeSavings({
    restaurants: 1,
    employees,
    lines: rows.map(({ c, ref }) => ({ category: c.id, cents: ref.cents, unit: ref.unit })),
  });
  return (
    <div className="grid items-stretch gap-6 lg:grid-cols-[1.15fr_1fr]">
      <div className="rounded-4xl border border-border bg-surface-2/60 p-5 sm:p-8">
        <p className="font-display text-lg font-bold">Des abonnements séparés</p>
        <p className="mt-1 text-sm text-muted">
          Prix public le plus bas relevé pour chaque besoin, pour un établissement de {employees} salariés. «
          Comparateur » : prix relevé sur un site comparatif, l&apos;éditeur n&apos;en publie pas.
        </p>
        <ul className="mt-6 space-y-2.5">
          {rows.map(({ c, ref }, i) => (
            <li key={c.id} className="st-bill" data-reveal="left" style={delay(i * 110)}>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{c.label}</p>
                <p className="truncate text-xs text-muted">
                  {ref.vendor} {ref.offer} · {formatEuros(ref.cents)} {UNIT_LABEL[ref.unit]}
                  {ref.secondary ? " · Comparateur" : ""}
                </p>
              </div>
              <p className="num shrink-0 font-display text-lg font-bold">
                {formatEuros(result.lines[i]?.monthlyCents ?? 0)}
              </p>
            </li>
          ))}
        </ul>
        <div
          className="mt-6 flex items-end justify-between border-t border-border-strong pt-5"
          data-reveal
          style={delay(700)}
        >
          <div>
            <p className="text-sm text-muted">Total par mois</p>
            <p className="num font-display text-4xl font-extrabold tracking-[-0.04em] text-danger">
              {formatEuros(result.monthlyCents)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-sm text-muted">Par an</p>
            <p className="num font-display text-2xl font-bold tracking-[-0.03em]">{formatEuros(result.yearlyCents)}</p>
          </div>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Prix publics relevés le {PRICES_CHECKED_LABEL}, hors options, matériel et remises ; chaque logiciel fait aussi
          des choses qu&apos;ALTAIR ne fait pas.{" "}
          <Link href="/decouvrir/comparateur" className="font-medium text-accent underline-offset-2 hover:underline">
            Sources et détail
          </Link>
        </p>
      </div>
      <div
        className="ink st-night st-spot flex flex-col justify-between rounded-4xl p-7 shadow-float sm:p-10"
        data-reveal="right"
      >
        <div aria-hidden className="st-aurora" />
        <div aria-hidden className="st-stars" />
        <div className="flex items-center gap-3">
          <AltairMark className="h-11 w-11" title="" />
          <p className="font-display text-xl font-semibold">ALTAIR</p>
        </div>
        <div className="py-10">
          <p className="font-display text-[clamp(6rem,16vw,11rem)] font-extrabold leading-[0.85] tracking-[-0.06em]">
            <span className="st-grad">0&nbsp;€</span>
          </p>
          <p className="mt-4 font-display text-2xl font-semibold">Par mois. Par an. Pour toujours.</p>
        </div>
        <ul className="space-y-2 text-sm text-white/75">
          {MODULES.slice(0, 4).map((m) => (
            <li key={m.slug} className="flex items-center gap-2.5">
              <span className="h-2 w-2 rounded-full" style={{ background: "#fff" }} />
              {m.name}
            </li>
          ))}
          <li className="pt-3">
            <Link href="/decouvrir/calculateur" className="st-btn st-btn-white st-btn-sm">
              Calculer mes économies
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </li>
        </ul>
      </div>
    </div>
  );
}

/** Le zéro géant : la gratuité à vie, et ce qu'elle ne couvre pas (frais de tiers). */
export function ZeroForever({ full = false }: { full?: boolean }) {
  return (
    <section className="ink st-night py-24 sm:py-36" aria-labelledby="zero-title">
      <div aria-hidden className="st-aurora" />
      <div aria-hidden className="st-stars" />
      <div aria-hidden className="st-gridlines" />
      <div className="st-wrap text-center">
        <p className="st-eyebrow" data-reveal>
          Notre modèle
        </p>
        <p className="st-zero mt-6" data-reveal="scale" aria-hidden>
          0&nbsp;€
        </p>
        <h2 id="zero-title" className="sr-only">
          ALTAIR coûte 0 €, à vie
        </h2>
        <div
          className="mx-auto mt-8 max-w-xl space-y-1 font-display text-[clamp(1.4rem,3.4vw,2.4rem)] font-bold tracking-[-0.03em]"
          data-reveal
        >
          <p>
            <span className="st-strike" style={delay(200)}>
              Pas pendant 7 jours.
            </span>
          </p>
          <p>
            <span className="st-strike" style={delay(600)}>
              Pas pendant 30 jours.
            </span>
          </p>
          <p>
            <span className="st-strike" style={delay(1000)}>
              Pas pendant un an.
            </span>
          </p>
          <p className="pt-3 text-[clamp(2.4rem,7vw,5rem)] font-extrabold leading-none tracking-[-0.05em]">
            <span className="st-grad">À VIE.</span>
          </p>
        </div>
        <ul className="mx-auto mt-14 grid max-w-4xl gap-4 text-left sm:grid-cols-3">
          {[
            [
              "Aucun abonnement",
              "Pas de formule, pas de palier, pas de période d'essai. Les modules ouverts aux membres sont inclus.",
            ],
            [
              "Aucune carte bancaire",
              "Vous créez votre compte et vous commencez. ALTAIR ne vous demandera jamais de moyen de paiement.",
            ],
            [
              "Aucun coût caché",
              "Pas de prix par utilisateur, par établissement ou par tablette. Les mises à jour sont incluses.",
            ],
          ].map(([t, d], i) => (
            <li key={t} className="st-glass st-spot rounded-3xl p-6" data-reveal style={delay(i * 120)}>
              <p className="font-display text-lg font-semibold">{t}</p>
              <p className="mt-2 text-sm leading-relaxed text-white/65">{d}</p>
            </li>
          ))}
        </ul>
        <div className="mx-auto mt-6 max-w-4xl rounded-3xl border border-white/12 p-6 text-left" data-reveal>
          <p className="font-display text-base font-semibold">Ce qui peut rester à votre charge, chez d&apos;autres</p>
          <p className="mt-2 text-sm leading-relaxed text-white/65">
            Votre matériel (tablette, téléphone, imprimante d&apos;étiquettes), vos impressions chez l&apos;imprimeur,
            votre connexion Internet, et les logiciels que vous choisissez de garder, comme votre caisse ou votre
            logiciel comptable. ALTAIR ne touche aucune commission sur ces services.
          </p>
        </div>
        {!full && (
          <Link href="/decouvrir/pourquoi" className="st-link mt-10 !text-white">
            Pourquoi ALTAIR est gratuit
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        )}
      </div>
    </section>
  );
}

/** Centre de contrôle : des établissements (fictifs) reliés au cœur ALTAIR. Aucun nombre annoncé. */
export function ControlCenter() {
  const nodes = [
    { x: 120, y: 90, n: "Brasserie", s: "HACCP du jour fait" },
    { x: 500, y: 52, n: "Bistrot", s: "Planning publié" },
    { x: 880, y: 90, n: "Café", s: "Commande envoyée" },
    { x: 80, y: 300, n: "Comptoir", s: "Inventaire en cours" },
    { x: 920, y: 300, n: "Trattoria", s: "2 relevés à faire" },
    { x: 150, y: 500, n: "Rooftop", s: "Livraison contrôlée" },
    { x: 500, y: 548, n: "Table d'hôtes", s: "Équipe au complet" },
    { x: 850, y: 500, n: "Cantine", s: "Carte mise à jour" },
  ];
  return (
    <div className="relative mx-auto max-w-5xl" data-reveal="scale">
      <svg
        viewBox="0 0 1000 600"
        className="hidden h-auto w-full sm:block"
        role="img"
        aria-label="Schéma : plusieurs établissements reliés à ALTAIR, chacun avec l'état de ses modules"
      >
        <defs>
          <radialGradient id="cc-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#3a70d6" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#3a70d6" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="cc-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ff8f8a" />
            <stop offset="100%" stopColor="#9cc8ff" />
          </linearGradient>
        </defs>
        <circle cx="500" cy="300" r="190" fill="url(#cc-core)" opacity="0.5" />
        {[110, 160, 215].map((r) => (
          <circle key={r} cx="500" cy="300" r={r} fill="none" stroke="rgb(255 255 255 / 0.08)" />
        ))}
        {nodes.map((n, i) => (
          <line
            key={i}
            x1="500"
            y1="300"
            x2={n.x}
            y2={n.y}
            stroke="url(#cc-line)"
            strokeWidth="1.5"
            className="st-flow"
            style={{ animationDelay: `${i * -0.4}s` }}
            opacity="0.75"
          />
        ))}
        <circle cx="500" cy="300" r="62" fill="#0c3974" stroke="rgb(255 255 255 / 0.35)" />
        <circle cx="500" cy="300" r="62" fill="none" stroke="#9cc8ff" className="st-node st-pulse" />
        <image href="/brand/altair-mark.svg" x="462" y="264" width="76" height="72" />
        {nodes.map((n, i) => (
          <g key={n.n}>
            <circle cx={n.x} cy={n.y} r="9" fill="#fff" />
            <circle
              cx={n.x}
              cy={n.y}
              r="9"
              fill="none"
              stroke="#fff"
              className="st-node st-pulse"
              style={{ animationDelay: `${i * 0.35}s` }}
            />
            <text
              x={n.x}
              y={n.y - 22}
              textAnchor="middle"
              fill="#f8f5ec"
              style={{ font: "600 19px var(--font-display)" }}
            >
              {n.n}
            </text>
            <text x={n.x} y={n.y + 34} textAnchor="middle" fill="#b9c3d8" style={{ font: "400 14px var(--font-sans)" }}>
              {n.s}
            </text>
          </g>
        ))}
      </svg>
      {/* Téléphone : le même schéma, en liste lisible. */}
      <div className="sm:hidden">
        <div className="relative mx-auto grid h-24 w-24 place-items-center rounded-full border border-white/30 bg-accent">
          <span aria-hidden className="st-pulse absolute inset-0 rounded-full border border-sky-light" />
          <AltairMark className="h-12 w-12" title="ALTAIR" />
        </div>
        <div aria-hidden className="mx-auto h-8 w-px bg-gradient-to-b from-sky-light to-transparent" />
        <ul className="grid grid-cols-2 gap-2.5 text-left">
          {nodes.map((n, i) => (
            <li key={n.n} className="st-glass rounded-2xl p-3.5">
              <p className="flex items-center gap-2 font-display text-sm font-semibold">
                <span className="relative grid h-2.5 w-2.5 place-items-center">
                  <span
                    aria-hidden
                    className="st-pulse absolute inset-0 rounded-full bg-white"
                    style={{ animationDelay: `${i * 0.35}s` }}
                  />
                  <span className="h-2 w-2 rounded-full bg-white" />
                </span>
                {n.n}
              </p>
              <p className="mt-1 text-xs text-white/60">{n.s}</p>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-3 text-center text-xs text-white/45">Illustration avec des établissements fictifs.</p>
    </div>
  );
}

/** Questions fréquentes : <details> natifs (clavier et lecteurs d'écran sans script). */
export function FaqList({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="mx-auto max-w-3xl divide-y divide-border rounded-sheet border border-border bg-surface shadow-xs">
      {items.map((f) => (
        <details key={f.q} className="group px-6 py-1 sm:px-8">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-display text-lg font-semibold tracking-[-0.01em] [&::-webkit-details-marker]:hidden">
            {f.q}
            <ChevronDown
              className="h-5 w-5 shrink-0 text-muted transition-transform duration-300 group-open:rotate-180"
              aria-hidden
            />
          </summary>
          <p className="pb-6 text-body leading-relaxed text-muted">{f.a}</p>
        </details>
      ))}
    </div>
  );
}
