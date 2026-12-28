/** Accueil : la direction coche les modules à afficher. */
import Link from "next/link";
import { Check } from "lucide-react";
import { PACKS, PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { saveModulePacksAction } from "./actions";
import { PACK_ICON, toneStyle } from "./packs-commun";

export function ReglagesModules({
  packs,
  home,
  reservations = 0,
  tablettes = {},
}: {
  packs: readonly PackCode[];
  home: string;
  /** Tables déjà prises, à venir : elles se suivent dans Marketing. */
  reservations?: number;
  /** Appareils partagés en service, par module. */
  tablettes?: Partial<Record<PackCode, number>>;
}) {
  const avecTablettes = PACKS.filter((p) => packs.includes(p.code) && tablettes[p.code]);
  return (
    <Card className="mb-6 scroll-mt-24" id="gerer-modules" data-packs-settings>
      <CardTitle
        hint="Cochez les modules à afficher."
        action={
          <Link
            href={home}
            className="inline-flex min-h-11 items-center text-meta font-semibold text-accent sm:min-h-8"
          >
            Fermer
          </Link>
        }
      >
        Modules de votre compte
      </CardTitle>
      <ActionForm
        action={saveModulePacksAction}
        hidden={{ packsVus: packs.join(",") }}
        submit="Enregistrer les modules"
        buttonClass={buttonClass("primary", "md")}
        className="flex flex-wrap items-center gap-x-4 gap-y-3 space-y-0 [&>div:last-child]:basis-full"
      >
        <div className="grid w-full basis-full gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {PACK_CODES.map((c) => {
            const p = PACKS.find((x) => x.code === c)!;
            const I = PACK_ICON[c];
            return (
              <label
                key={c}
                style={toneStyle(c)}
                className="group/opt flex cursor-pointer items-center gap-3 rounded-2xl border border-border bg-surface p-3 transition-colors hover:border-[var(--tone)] has-[:checked]:border-[var(--tone)] has-[:checked]:bg-[var(--tone-soft)]/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--tone)] has-[:focus-visible]:ring-offset-2"
              >
                <input
                  type="checkbox"
                  name="packs"
                  value={c}
                  defaultChecked={packs.includes(c)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--tone-soft)] text-[var(--tone)]"
                >
                  <I className="h-[18px] w-[18px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-fg">{p.label}</span>
                  <span className="block text-xs text-muted group-has-[:checked]/opt:hidden">Masqué</span>
                  <span className="hidden text-xs font-medium text-[var(--tone)] group-has-[:checked]/opt:block">
                    Affiché
                  </span>
                </span>
                <span
                  aria-hidden
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 border-border text-white peer-checked:border-[var(--tone)] peer-checked:bg-[var(--tone)]"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                </span>
              </label>
            );
          })}
        </div>
        <p className="min-w-0 flex-1 basis-64 text-xs leading-relaxed text-muted">
          Un module masqué garde ses données. Ses publications et envois automatiques s&apos;arrêtent.
          {reservations > 0 && packs.includes("marketing") && (
            <span className="block font-semibold text-fg" data-reservations-a-venir>
              {pluriel(reservations, "réservation")} à venir : sans Marketing, cette liste n&apos;est plus visible et la
              réservation en ligne se ferme.
            </span>
          )}
          {avecTablettes.length > 0 && (
            <span className="block font-semibold text-fg" data-tablettes-en-service>
              Tablettes en service : {avecTablettes.map((p) => `${p.label} (${tablettes[p.code]})`).join(", ")}. Elles
              s&apos;arrêtent si leur module est masqué.
            </span>
          )}
        </p>
      </ActionForm>
    </Card>
  );
}
