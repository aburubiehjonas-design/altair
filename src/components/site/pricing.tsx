import { ArrowRight, Check } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { delay } from "@/components/site/parts";
import {
  GROUP_DISCOUNT_PERCENT,
  LAUNCH_MONTHS,
  LAUNCH_PLACES,
  TRIAL_MONTHS,
  monthQuote,
  priceLabel,
} from "@/lib/billing/pricing";
import { MODULES } from "@/lib/site/catalog";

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
            <span className="text-2xl font-bold tracking-[-0.01em]">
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
      <p className="mx-auto mt-5 max-w-xl text-balance text-body text-white/80">
        {open
          ? `Tous les modules, sans carte bancaire. Ensuite, chaque nouveau membre a ${TRIAL_MONTHS}\u00a0mois d'essai.`
          : `Les ${LAUNCH_PLACES} places de lancement sont prises. Vous essayez tous les modules avant de choisir.`}
      </p>
    </div>
  );
}

const INCLUDED = [
  "Toute l'équipe, sans limite de comptes",
  "Tablettes, téléphones et applications",
  "Mises à jour et nouveautés",
  "Assistance par l'équipe ALTAIR",
];
const STEPS = [
  { t: "Vous essayez", d: "Tous les modules, sans donner votre compte bancaire." },
  { t: "Vous signez en ligne", d: "Votre IBAN, une case, un bouton. Aucun papier à renvoyer." },
  { t: "Tout est automatique", d: "Facture par e-mail, puis prélèvement chaque mois." },
];

const Tick = ({ children }: { children: string }) => (
  <li className="flex items-start gap-2">
    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
    <span>{children}</span>
  </li>
);

/** La formule unique et le tarif groupe. Prix hors taxes, avec le montant TTC juste en dessous. `steps` : page Tarifs seule. */
export function PriceCards({ signupOpen, steps = false }: { signupOpen: boolean; steps?: boolean }) {
  const start = signupOpen
    ? { href: "/inscription", label: "Créer mon compte" }
    : { href: "/login", label: "Se connecter" };
  const [one, group] = [monthQuote(), monthQuote(true)];
  return (
    <>
      <div
        className="st-card mx-auto grid max-w-4xl gap-8 border-2 border-accent p-7 sm:p-10 md:grid-cols-2"
        data-reveal
        data-formule
      >
        <div className="flex flex-col">
          <h2 className="font-display text-xl font-bold tracking-[-0.02em]">ALTAIR, tous les modules</h2>
          <p className="mt-4 flex flex-wrap items-baseline gap-x-2">
            <span className="num font-display text-6xl font-extrabold tracking-[-0.04em]">{priceLabel(one.ht)}</span>
            <span className="text-sm font-medium text-muted">HT par mois et par restaurant</span>
          </p>
          <p className="mt-2 text-meta text-muted">Soit {priceLabel(one.ttc)} TTC. Engagement d&apos;un an.</p>
          <p className="mt-5 text-body leading-relaxed">
            Un seul prix, quel que soit le nombre de salariés. Il commence après votre période gratuite.
          </p>
          <p className="mb-7 mt-4 text-sm leading-relaxed text-muted">
            Votre caisse, votre comptabilité et votre logiciel de paie restent à part&nbsp;: ALTAIR ne les remplace pas.
          </p>
          <Link href={start.href} className="st-btn st-btn-red mt-auto">
            {start.label}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        <div className="grid content-start gap-6 text-sm">
          <div>
            <p className="text-meta font-semibold text-muted">Les modules</p>
            <ul className="mt-2 space-y-1.5 st-prix-modules">
              {[...MODULES.map((m) => m.name), "IA.LTAIR"].map((x) => (
                <Tick key={x}>{x}</Tick>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-meta font-semibold text-muted">Toujours compris</p>
            <ul className="mt-2 space-y-1.5">
              {INCLUDED.map((x) => (
                <Tick key={x}>{x}</Tick>
              ))}
            </ul>
          </div>
        </div>
      </div>
      <div className="st-card mx-auto mt-4 max-w-4xl p-7 sm:px-10" data-reveal data-tarif-groupe>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 basis-72">
            <h2 className="font-display text-xl font-bold tracking-[-0.02em]">
              Groupe : −{GROUP_DISCOUNT_PERCENT} % dès deux restaurants
            </h2>
            <p className="mt-2 text-body leading-relaxed text-muted">
              La remise s&apos;applique toute seule. Chaque restaurant a sa propre facture, au nom de sa société.
            </p>
          </div>
          <p className="num text-2xl font-bold">
            {priceLabel(group.ht)} HT
            <span className="block text-meta font-normal text-muted">par mois et par restaurant</span>
          </p>
        </div>
      </div>
      {steps && (
        <ol className="mx-auto mt-12 grid max-w-4xl gap-4 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.t} className="st-card p-6" data-reveal style={delay(i * 100)}>
              <p className="num font-display text-2xl font-extrabold text-accent">{i + 1}</p>
              <h3 className="mt-2 font-display text-lead font-bold">{s.t}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">{s.d}</p>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
