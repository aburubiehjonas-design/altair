import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { DAYS, DAY_LABELS, GOOGLE_DESCRIPTION_MAX, SLOTS_PER_DAY, type FicheEdit } from "@/lib/google/fiche-edit";
import { saveGoogleSectionAction } from "./actions";

const area = "w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";
const box = "rounded-xl border border-border p-3";

/**
 * Fiche Google reliée (v0.623.3, demande de Jonas : « modifier ce que je veux et enregistrer qu'une catégorie ») :
 * une partie = un formulaire = un bouton. Seule la partie enregistrée part chez Google.
 */
export function GoogleSections({ fiche, establishmentId }: { fiche: FicheEdit; establishmentId: string }) {
  const form = (section: string, label: string) => ({
    action: saveGoogleSectionAction,
    hidden: { establishmentId, section },
    submit: `Enregistrer ${label} sur Google`,
  });
  return (
    <div className="mb-4 space-y-3" data-google-sections>
      <p className="text-xs text-muted">
        Chaque partie s&apos;enregistre seule : seule la partie enregistrée est envoyée à votre fiche Google, les autres
        ne changent pas.
      </p>
      <section className={box} data-google-section="description">
        <ActionForm {...form("description", "la description")}>
          <Label htmlFor="g-desc">Description sur Google</Label>
          <textarea
            id="g-desc"
            name="description"
            maxLength={GOOGLE_DESCRIPTION_MAX}
            defaultValue={fiche.description}
            className={`${area} min-h-32`}
          />
        </ActionForm>
      </section>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section className={box} data-google-section="phone">
          <ActionForm {...form("phone", "le téléphone")}>
            <Label htmlFor="g-phone">Téléphone sur Google</Label>
            <Input id="g-phone" name="phone" type="tel" defaultValue={fiche.phone} />
          </ActionForm>
        </section>
        <section className={box} data-google-section="website">
          <ActionForm {...form("website", "le site")}>
            <Label htmlFor="g-web">Site internet sur Google</Label>
            <Input id="g-web" name="website" type="url" defaultValue={fiche.website} placeholder="https://" />
          </ActionForm>
        </section>
      </div>
      <section className={box} data-google-section="hours" data-google-hours>
        <ActionForm {...form("hours", "les horaires")}>
          <p className="text-sm font-medium">Horaires sur Google</p>
          <p className="mb-2 text-xs text-muted">
            Deux plages par jour (midi et soir). Laissez vide un jour de fermeture. Une fermeture après minuit finit le
            lendemain.
          </p>
          <div className="space-y-2">
            {DAYS.map((d) => (
              <div key={d} className="grid grid-cols-[84px_1fr] items-center gap-2 text-sm" data-day={d}>
                <span>{DAY_LABELS[d]}</span>
                <div className="flex flex-wrap gap-2">
                  {Array.from({ length: Math.max(SLOTS_PER_DAY, fiche.hours[d].length) }, (_, n) => (
                    <span key={n} className="inline-flex items-center gap-1">
                      <Input
                        aria-label={`${DAY_LABELS[d]}, plage ${n + 1}, ouverture`}
                        name={`h_${d}_${n}_o`}
                        type="time"
                        defaultValue={fiche.hours[d][n]?.open ?? ""}
                        className="w-28"
                      />
                      <span aria-hidden>–</span>
                      <Input
                        aria-label={`${DAY_LABELS[d]}, plage ${n + 1}, fermeture`}
                        name={`h_${d}_${n}_c`}
                        type="time"
                        defaultValue={fiche.hours[d][n]?.close ?? ""}
                        className="w-28"
                      />
                    </span>
                  ))}
                  {fiche.hours[d].length === 0 && <span className="self-center text-xs text-muted">Fermé</span>}
                </div>
              </div>
            ))}
          </div>
          {!fiche.hasHours && (
            <p className="mt-2 text-xs text-warning">Aucun horaire sur votre fiche Google : ajoutez-les ici.</p>
          )}
        </ActionForm>
      </section>
    </div>
  );
}
