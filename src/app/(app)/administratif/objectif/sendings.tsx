import { LienIci } from "@/components/ui/lien-ici";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { Alert, Card, CardTitle } from "@/components/ui/primitives";
import type { SendingSettings } from "@/lib/services/administratif/administratif-objectifs-envois";
import { saveSendingsAction } from "./actions";

const KINDS = [
  { name: "week", when: "Chaque lundi, 9 h", label: "Point de la semaine", what: "1 page" },
  { name: "review", when: "Le 1er du mois, 9 h", label: "Bilan du mois passé", what: "7 pages" },
  { name: "plan", when: "Le 1er du mois, 9 h", label: "Plan du mois qui commence", what: "6 pages" },
] as const;
const box =
  "flex cursor-pointer items-start gap-3 rounded-[var(--radius-card)] border border-border p-3.5 has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-disabled:cursor-default";

/** Ce qui part tout seul, et à qui. Tout est coupé tant que la direction ne coche rien. */
export function Sendings({ s, establishmentId }: { s: SendingSettings; establishmentId: string }) {
  // Départ ou droit retiré : l'envoi reste coché, mais plus personne ne le reçoit.
  const nobody = (s.week || s.review || s.plan) && !s.people.some((p) => s.recipients.includes(p.id));
  const fields = (
    <>
      <fieldset disabled={!s.manage} className="grid gap-3 sm:grid-cols-3">
        <legend className="sr-only">Envois</legend>
        {KINDS.map((k) => (
          <label key={k.name} className={box}>
            <input type="checkbox" name={k.name} defaultChecked={s[k.name]} className="mt-1" />
            <span className="min-w-0">
              <span className="block text-sm text-muted">{k.when}</span>
              <span className="block font-semibold">{k.label}</span>
              <span className="block text-sm text-muted">PDF, {k.what}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {s.manage && (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Qui les reçoit</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {s.people.map((p) => (
              <label key={p.id} className={box + " min-h-11 py-2.5"}>
                <input
                  type="checkbox"
                  name="recipients"
                  value={p.id}
                  defaultChecked={s.recipients.includes(p.id)}
                  className="mt-1"
                />
                <span className="min-w-0 text-sm">
                  <span className="block break-words font-semibold">{p.name}</span>
                  <span className="block break-all text-muted">{p.email}</span>
                  {p.light && <span className="block text-muted">Version sans salaires</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </>
  );
  return (
    <Card id="envois" className="mt-5" data-sendings>
      <CardTitle>Envoi automatique par e-mail</CardTitle>
      {s.manage && !s.mailReady && (
        <Alert tone="warning" title="L'envoi d'e-mails n'est pas activé">
          Rien ne partira avant :{" "}
          <LienIci href="/administration/connexions" className="font-semibold text-accent hover:underline">
            activer l&apos;envoi dans Réglages › Connexions
          </LienIci>
          .
        </Alert>
      )}
      {s.manage && nobody && (
        <Alert tone="warning" title="Plus personne ne reçoit ces envois">
          Les personnes choisies n&apos;ont plus accès aux ventes. Cochez-en au moins une autre.
        </Alert>
      )}
      {s.manage ? (
        <ActionForm
          action={saveSendingsAction}
          hidden={{ establishmentId }}
          submit="Enregistrer les envois"
          className="mt-3 space-y-4"
        >
          <OpenedSince />
          {fields}
        </ActionForm>
      ) : (
        <div className="mt-3">{fields}</div>
      )}
      <p className="mt-3 text-sm text-muted">
        Chacun reçoit seulement ce que son compte a le droit de voir. Si les ventes de la veille ne sont pas encore
        importées, l&apos;envoi attend le lendemain.
      </p>
    </Card>
  );
}
