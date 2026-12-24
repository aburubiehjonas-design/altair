import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, PageHeader, buttonClass } from "@/components/ui/primitives";
import { SettingsDisclosure, SettingsGroup, SettingsPage } from "@/components/ui/settings-list";
import { HOLDABLE, retentionOverview, upcomingRecords } from "@/lib/services/compliance/retention";
import { AUDIT_IP_MONTHS, NOTICE_DAYS, durationLabel } from "@/lib/privacy/retention";
import { holdRecordAction, releaseHoldAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Durées de conservation" };
const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
const field = "h-10 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs sm:w-72";

/**
 * Durées de conservation des données personnelles (v0.489, lot 3 Base de données) : chaque règle, son préavis, ses
 * prochains effacements et les fiches gardées avec un motif. Lecture « Données personnelles : voir », garde « gérer ».
 */
export default async function RetentionPage() {
  const s = await requirePage("privacy.view");
  const o = await retentionOverview(s.ctx);
  const upcoming = Object.fromEntries(
    await Promise.all(
      o.rules
        .filter((r) => HOLDABLE.includes(r.key) && r.soon > 0)
        .map(async (r) => [r.key, await upcomingRecords(s.ctx, r.key)] as const),
    ),
  );
  return (
    <>
      <PageHeader
        eyebrow="Journal et données"
        title="Durées de conservation"
        description={`Données effacées une fois leur délai passé. Vous êtes prévenu ${NOTICE_DAYS} jours avant.`}
      />
      <div className="mb-4">
        <Alert tone="info" title="Durées tirées des référentiels de la CNIL et du Code du travail.">
          La CNIL précise que ses référentiels ne sont pas obligatoires : faites-les confirmer par votre conseil (DPO,
          juriste). Le journal « qui a fait quoi » est gardé comme preuve : seule l&apos;adresse IP y est effacée après{" "}
          {durationLabel(AUDIT_IP_MONTHS)}. Pennylane et Cashpad ne sont jamais touchés.
        </Alert>
      </div>
      {!o.wholeAccount && (
        <div className="mb-4" data-retention-partial>
          <Alert tone="info" title="Vous voyez les règles, pas les fiches.">
            Les fiches gardées et celles qui arrivent au bout de leur durée concernent tous les établissements : seul un
            responsable de tous les établissements les voit et peut en garder une.
          </Alert>
        </div>
      )}
      {/* Audit 360° C07-011 : une ligne par règle, dépliée d'office quand une fiche approche de sa date ou est gardée
          (avant : cinq écrans de cartes au téléphone). Rien n'est retiré. */}
      <SettingsPage>
        <SettingsGroup title="Vos données, règle par règle">
          {o.rules.map((r) => (
            <SettingsDisclosure
              key={r.key}
              id={r.key}
              label={r.label}
              hint={`${durationLabel(r.months)}, puis ${r.action === "effacer" ? "effacé" : "anonymisé"}`}
              open={r.soon > 0 || r.holds.length > 0}
              data-retention-rule={r.key}
            >
              <p className="mb-2 text-meta text-muted">
                {r.where} · à partir de : {r.start.toLowerCase()}
              </p>
              <p className="mb-2 text-sm">
                {r.soon > 0 ? (
                  <Badge tone="warning">
                    {pluriel(r.soon, "fiche")} dans les {NOTICE_DAYS + 7} prochains jours
                  </Badge>
                ) : (
                  <span className="text-muted">Rien à effacer prochainement.</span>
                )}
              </p>
              <p className="text-sm text-fg">{r.effect}</p>
              <p className="mt-1 text-xs text-muted">
                Source : {r.source}.
                {r.lastRunAt
                  ? ` Dernier passage le ${day(r.lastRunAt)}${r.lastApplied ? ` : ${pluriel(r.lastApplied, "fiche traitée")}` : ""}.`
                  : ""}
                {r.due > 0 && r.firstNoticeAt ? ` Préavis envoyé le ${day(r.firstNoticeAt)}.` : ""}
              </p>
              {r.holds.length > 0 && (
                <ul className="mt-3 space-y-2" data-retention-holds>
                  {r.holds.map((h) => (
                    <li
                      key={h.id}
                      className="flex flex-wrap items-center gap-3 rounded-btn bg-surface-2/60 px-3 py-2 text-sm"
                    >
                      <span>
                        <span className="font-semibold">{h.label ?? "Fiche supprimée depuis"}</span> · gardée :{" "}
                        <span className="italic">{h.reason}</span>{" "}
                        <span className="text-xs text-muted">(depuis le {day(h.createdAt)})</span>
                      </span>
                      {o.canManage && (
                        <ActionForm
                          action={releaseHoldAction}
                          hidden={{ holdId: h.id }}
                          submit="Ne plus la garder"
                          confirm={{
                            title: h.label ? `Ne plus garder « ${h.label} » ?` : "Ne plus garder cette fiche ?",
                            message: `Elle sera ${r.action === "effacer" ? "effacée" : "anonymisée"} à la fin de sa durée de conservation, dès la nuit prochaine si cette durée est déjà passée. C'est définitif.`,
                            confirmLabel: "Ne plus la garder",
                          }}
                          className="space-y-0"
                          buttonClass="h-8 rounded-btn border border-border px-3 text-xs font-semibold text-fg hover:bg-surface"
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {o.canManage && (upcoming[r.key]?.length ?? 0) > 0 && (
                <details className="mt-3 text-sm" data-retention-upcoming>
                  <summary className="cursor-pointer font-medium text-accent">
                    Garder une fiche ({upcoming[r.key]!.length})
                  </summary>
                  <ActionForm
                    action={holdRecordAction}
                    hidden={{ ruleKey: r.key }}
                    submit="Garder cette fiche"
                    className="mt-2 flex flex-wrap items-end gap-3 space-y-0"
                    buttonClass={buttonClass("secondary", "sm")}
                  >
                    <div>
                      <label className="mb-1 block text-xs font-medium" htmlFor={`f-${r.key}`}>
                        Fiche
                      </label>
                      <select id={`f-${r.key}`} name="entityId" className={field} required>
                        {upcoming[r.key]!.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium" htmlFor={`m-${r.key}`}>
                        Motif
                      </label>
                      <input
                        id={`m-${r.key}`}
                        name="reason"
                        required
                        minLength={3}
                        maxLength={500}
                        placeholder="ex. litige prud'homal en cours"
                        className={field}
                      />
                    </div>
                  </ActionForm>
                </details>
              )}
            </SettingsDisclosure>
          ))}
        </SettingsGroup>
      </SettingsPage>
    </>
  );
}
