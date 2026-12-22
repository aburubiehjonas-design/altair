import { ArrowRight, Check } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { delay } from "@/components/site/parts";
import {
  ALL_MODULES_PRICE_CENTS,
  GROUP_DISCOUNT_PERCENT,
  LAUNCH_MONTHS,
  LAUNCH_PLACES,
  MODULE_PRICE_CENTS,
  TRIAL_MONTHS,
  groupPriceCents,
  priceCents,
  ttcCents,
} from "@/lib/billing/pricing";
import { PACKS } from "@/lib/modules/packs";

/** Places restantes : le nombre réel, avec une pastille par place. `null` : nombre indisponible, rien n'est inventé. */
export function LaunchPlaces({ places }: { places: number | null }) {
  const open = places === null || places > 0;
  return (
    <div
      className="ink st-night rounded-4xl px-6 py-10 text-center sm:px-10 sm:py-12"
      data-launch-places={places ?? ""}
    >
      <div aria-hidden className="st-aurora" />
      <p className="text-meta font-semibold uppercase tracking-[0.16em] text-white/75">Offre de lancement</p>
      <h2 className="st-h2 mx-auto mt-3 max-w-3xl">
        {open ? (
          <>
            {LAUNCH_MONTHS} mois gratuits <span className="st-grad">pour les {LAUNCH_PLACES} premiers membres.</span>
          </>
        ) : (
          <>
            {TRIAL_MONTHS} mois d&apos;essai gratuit, <span className="st-grad">sans carte bancaire.</span>
          </>
        )}
      </h2>
      {places !== null && places > 0 && (
        <>
          <p className="mt-6 font-display text-5xl font-extrabold tracking-[-0.04em]">
            <span className="num">{places}</span>{" "}
            <span className="text-2xl font-bold">
              place{places > 1 ? "s" : ""} restante{places > 1 ? "s" : ""}
            </span>
          </p>
          <ul className="mt-5 flex flex-wrap justify-center gap-2" aria-hidden>
            {Array.from({ length: LAUNCH_PLACES }, (_, i) => (
              <li key={i} className={`h-3 w-3 rounded-full ${i < places ? "bg-ko-light" : "border border-white/40"}`} />
            ))}
          </ul>
        </>
      )}
      <p className="mx-auto mt-5 max-w-xl text-body text-white/80">
        {open
          ? `Tous les modules, sans carte bancaire. Ensuite, chaque nouveau membre a ${TRIAL_MONTHS}\u00a0mois d'essai.`
          : `Les ${LAUNCH_PLACES} places de lancement sont prises. Vous essayez tous les modules avant de choisir.`}
      </p>
    </div>
  );
}

const card = "st-card flex flex-col p-7 sm:p-8";

/** Les deux formules et le tarif groupe. Prix hors taxes, avec le montant TTC juste en dessous. */
export function PriceCards({ signupOpen }: { signupOpen: boolean }) {
  const start = signupOpen
    ? { href: "/inscription", label: "Créer mon compte" }
    : { href: "/login", label: "Se connecter" };
  const plans = [
    {
      title: "Un module",
      cents: MODULE_PRICE_CENTS,
      text: "Prenez seulement ce qu'il vous faut, ajoutez ou retirez un module quand vous voulez.",
      points: PACKS.map((p) => p.label),
      pointsTitle: "Au choix",
      main: false,
    },
    {
      title: "Tous les modules",
      cents: ALL_MODULES_PRICE_CENTS,
      text: "Hygiène, équipe, achats, marketing et finances reliés entre eux. Plus avantageux dès quatre modules.",
      points: PACKS.map((p) => p.label),
      pointsTitle: "Compris",
      main: true,
    },
  ];
  return (
    <>
      <ul className="mx-auto grid max-w-4xl gap-4 md:grid-cols-2">
        {plans.map((p, i) => (
          <li
            key={p.title}
            className={`${card} ${p.main ? "border-2 border-accent" : ""}`}
            data-reveal
            style={delay(i * 100)}
          >
            <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{p.title}</h3>
            <p className="mt-4 flex flex-wrap items-baseline gap-x-2">
              <span className="num font-display text-5xl font-extrabold tracking-[-0.04em]">{priceCents(p.cents)}</span>
              <span className="text-sm font-medium text-muted">HT par mois</span>
            </p>
            <p className="mt-1 text-meta text-muted">
              {priceCents(ttcCents(p.cents))} TTC, par établissement, sans engagement
            </p>
            <p className="mt-4 text-body leading-relaxed">{p.text}</p>
            <p className="mt-5 text-meta font-semibold text-muted">{p.pointsTitle}</p>
            <ul className="mb-7 mt-2 space-y-1.5 text-sm">
              {p.points.map((x) => (
                <li key={x} className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-success" aria-hidden />
                  {x}
                </li>
              ))}
            </ul>
            <Link href={start.href} className={`st-btn mt-auto ${p.main ? "st-btn-red" : "st-btn-navy"}`}>
              {start.label}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      <div className="st-card mx-auto mt-4 max-w-4xl p-7 sm:p-8" data-reveal data-tarif-groupe>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 basis-72">
            <h3 className="font-display text-xl font-bold tracking-[-0.02em]">
              Groupe : −{GROUP_DISCOUNT_PERCENT} % dès deux établissements
            </h3>
            <p className="mt-2 text-body leading-relaxed text-muted">
              Remise automatique, sans engagement. Chaque établissement a sa propre facture, au nom de sa société.
            </p>
          </div>
          <p className="num text-body font-semibold">
            {priceCents(groupPriceCents(MODULE_PRICE_CENTS))} HT le module
            <br />
            {priceCents(groupPriceCents(ALL_MODULES_PRICE_CENTS))} HT tous les modules
            <span className="block text-meta font-normal text-muted">par établissement et par mois</span>
          </p>
        </div>
      </div>
    </>
  );
}
