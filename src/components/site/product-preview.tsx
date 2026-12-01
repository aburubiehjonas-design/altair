import { ArrowUpRight, Bell, CalendarRange, ChefHat, LayoutDashboard, LineChart, ShieldCheck, Users } from "lucide-react";
import { AltairMark } from "@/components/brand/logo";

const BARS = [42, 55, 48, 61, 74, 96, 88, 51, 58, 63, 70, 82, 100, 91];
const KPIS = [
  { label: "Chiffre d'affaires HT", value: "6 935 €", delta: "+12,4 %", up: true },
  { label: "Marge brute estimée", value: "58,8 %", delta: "+2,1 pt", up: true },
  { label: "Coût du personnel", value: "31,6 %", delta: "−1,8 pt", up: true },
];

/**
 * Aperçu de l'interface pour le site public : une composition dessinée (pas une capture), avec des chiffres d'illustration
 * signalés comme tels. Décoratif : masqué aux lecteurs d'écran, la légende le décrit.
 */
export function ProductPreview() {
  return (
    <figure className="relative">
      <div aria-hidden className="relative overflow-hidden rounded-[20px] border border-border bg-surface shadow-float">
        <div className="flex h-9 items-center gap-1.5 border-b border-border bg-surface-2 px-4">
          <span className="h-2.5 w-2.5 rounded-full bg-border-strong" /><span className="h-2.5 w-2.5 rounded-full bg-border-strong" /><span className="h-2.5 w-2.5 rounded-full bg-border-strong" />
          <span className="ml-3 hidden h-5 flex-1 max-w-64 items-center rounded-full bg-surface px-3 text-[10px] text-muted sm:flex">altair · centre de commande</span>
        </div>
        <div className="grid grid-cols-[52px_1fr] sm:grid-cols-[168px_1fr]">
          <div className="border-r border-border bg-surface px-2.5 py-4 sm:px-3">
            <div className="mb-5 flex items-center gap-2 px-1"><AltairMark className="h-6 w-6" title="" /><span className="hidden font-display text-[11px] font-bold tracking-[0.3em] sm:block">ALTAIR</span></div>
            {[[LayoutDashboard, "Accueil", true], [LineChart, "Bénéfice", false], [CalendarRange, "Planning", false], [ChefHat, "Fiches techniques", false], [ShieldCheck, "HACCP", false], [Users, "Équipe", false], [Bell, "Alertes", false]].map(([I, l, on]) => {
              const Icon = I as typeof Bell;
              return (
                <div key={l as string} className={`mb-0.5 flex h-7 items-center justify-center gap-2 rounded-md px-2 text-[11px] sm:justify-start ${on ? "bg-surface-3 font-semibold text-fg" : "text-muted"}`}>
                  <Icon className="h-3.5 w-3.5 shrink-0" /><span className="hidden truncate sm:block">{l as string}</span>
                </div>
              );
            })}
          </div>
          <div className="min-w-0 bg-bg p-3 sm:p-5">
            <div className="ink relative overflow-hidden rounded-xl bg-side px-4 py-4">
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_120%_at_90%_0%,var(--ink-glow),transparent_70%)]" />
              <p className="relative font-serif text-xl italic sm:text-2xl">Bonjour, Camille.</p>
              <p className="relative mt-0.5 text-[10px] text-muted">Service du midi · 86 couverts réservés</p>
            </div>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
              {KPIS.map((k) => (
                <div key={k.label} className="rounded-xl border border-border bg-surface p-3 shadow-xs">
                  <p className="truncate text-[10px] text-muted">{k.label}</p>
                  <p className="num mt-1 text-lg font-bold leading-none tracking-tight text-fg">{k.value}</p>
                  <p className="mt-1.5 inline-flex items-center gap-0.5 rounded-full bg-success/12 px-1.5 py-0.5 text-[9px] font-semibold text-success"><ArrowUpRight className="h-2.5 w-2.5" />{k.delta}</p>
                </div>
              ))}
            </div>
            <div className="mt-2.5 rounded-xl border border-border bg-surface p-3 shadow-xs">
              <div className="flex items-center justify-between"><p className="text-[10px] font-semibold text-fg">Ventes des 14 derniers jours</p><p className="text-[9px] text-muted">HT</p></div>
              <div className="mt-3 flex h-20 items-end gap-1 sm:h-24 sm:gap-1.5">
                {BARS.map((h, i) => <span key={i} className={`flex-1 rounded-t-[3px] ${h === 100 ? "bg-aube" : "bg-[linear-gradient(180deg,var(--accent-text),var(--accent))]"}`} style={{ height: `${h}%` }} />)}
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-muted">Aperçu de l&apos;interface. Les chiffres affichés ici sont des exemples d&apos;illustration.</figcaption>
    </figure>
  );
}
