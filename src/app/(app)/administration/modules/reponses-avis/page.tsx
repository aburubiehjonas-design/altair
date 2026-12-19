import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getReputationPolicy } from "@/lib/services/marketing/reputation-policy";
import { LEVEL_KEYS, getAutopublish } from "@/lib/services/marketing/review-autopublish";
import { saveReplyRulesAction } from "@/app/(app)/reputation/google-actions";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "@/app/(app)/scope-data";
import { Stars } from "@/app/(app)/reputation/ui";

export const metadata: Metadata = { title: "Réponses aux avis" };
const area = "min-h-24 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm";
const EXAMPLE: Record<string, string> = {
  "5": "Merci beaucoup {prenom} pour ces 5 étoiles ! Toute l'équipe de {etablissement} a hâte de vous revoir.",
  "4": "Merci {prenom} pour votre avis ! Nous serons ravis de vous accueillir à nouveau à {etablissement}.",
  "3": "Merci {prenom} pour votre retour. Nous allons travailler sur vos remarques pour faire encore mieux.",
  "2": "Bonjour {prenom}, nous sommes désolés que votre visite n'ait pas été à la hauteur. Merci de nous avoir prévenus.",
  "1": "Bonjour {prenom}, nous sommes sincèrement désolés. Votre avis a été transmis à la direction.",
};

/**
 * Réponses aux avis (v0.329 ; dans Réglages › Modules depuis la v0.569, délai d'1 h et phrase personnalisée), version simple : une réponse par note de 5 ★ à 1 ★, « Valider »,
 * et un interrupteur « Automatique ». Ton, langue, mots interdits, alertes et transmission ne sont plus affichés
 * (réglages déjà enregistrés conservés).
 */
export default async function ReplyRulesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const manage = hasPermission(s.ctx, "reviews.manage");
  const raw = typeof sp.c === "string" ? sp.c : "";
  const est =
    scope.establishments.find((e) => e.id === raw) ??
    scope.establishments.find((e) => e.id === scope.selection) ??
    scope.establishments[0] ??
    null;
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const p = await getReputationPolicy(s.ctx, est.id);
  const auto = await getAutopublish(s.ctx, est.id);
  const isDemo = !!s.org?.isDemo || auto.isDemo;
  const ready = auto.googleConnected && !!auto.location && !isDemo;
  const autoOn = ready && !auto.pausedReason && LEVEL_KEYS.some((k) => auto.levels[k].enabled);
  const tab = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-semibold lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`;
  const text = (k: string) => p.effective.levels[Number(k) as 1].template ?? "";
  return (
    <>
      <PageHeader
        eyebrow={`Réglages · Modules · ${est.name}`}
        title="Réponses aux avis"
        description="Une réponse par note. ALTAIR l'adapte à chaque avis (prénom, ce que le client a aimé ou regretté) et la publie sur Google 1 heure après l'arrivée de l'avis."
        actions={
          <Link href="/reputation" className="text-sm text-accent underline">
            Voir les avis
          </Link>
        }
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {scope.establishments.map((e) => (
            <Link
              key={e.id}
              href={`/administration/modules/reponses-avis?c=${e.id}`}
              aria-current={est.id === e.id ? "page" : undefined}
              className={tab(est.id === e.id)}
            >
              {e.name}
            </Link>
          ))}
        </nav>
      )}
      {auto.pausedReason && (
        <div className="mb-4">
          <Alert tone="warning" title={`Automatique en pause : ${auto.pausedReason}`} />
        </div>
      )}
      {manage ? (
        <ActionForm
          action={saveReplyRulesAction}
          hidden={{ establishmentId: est.id, autoWas: autoOn ? "on" : "" }}
          submit="Valider"
          buttonClass="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-6 text-sm font-semibold text-white disabled:opacity-50 lg:h-10"
        >
          <Card>
            <CardTitle hint="{prenom} est remplacé par le prénom du client, {etablissement} par le nom du restaurant. ALTAIR ajoute une phrase sur ce que le client a écrit (service, plats, attente…). Laissé vide : ALTAIR écrit toute la réponse.">
              Vos réponses par note
            </CardTitle>
            <ul className="space-y-4">
              {LEVEL_KEYS.map((k) => (
                <li key={k} data-level={k}>
                  <label htmlFor={`text_${k}`} className="mb-1 flex items-center gap-1 text-sm font-semibold">
                    <Stars n={Number(k)} />{" "}
                    <span className="ml-1">
                      {k} étoile{k === "1" ? "" : "s"}
                    </span>
                  </label>
                  <textarea
                    id={`text_${k}`}
                    name={`text_${k}`}
                    maxLength={1000}
                    defaultValue={text(k)}
                    className={area}
                    placeholder={EXAMPLE[k]}
                  />
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <label className={`flex items-start gap-3 ${ready ? "" : "opacity-60"}`} data-auto-switch>
              <input
                type="checkbox"
                name="auto"
                role="switch"
                defaultChecked={autoOn}
                disabled={!ready}
                className="mt-0.5 h-6 w-6 shrink-0"
              />
              <span>
                <span className="block text-sm font-semibold">Automatique</span>
                <span className="block text-sm text-muted">
                  {ready ? (
                    "Activé : chaque nouvel avis Google reçoit sa réponse personnalisée 1 heure après son arrivée (publication de 8 h à 22 h). Pendant cette heure, vous pouvez la modifier ou l'annuler depuis l'avis. Désactivé : rien n'est publié tout seul."
                  ) : isDemo ? (
                    "Organisation de démonstration : rien n'est publié sur Google."
                  ) : (
                    <>
                      Reliez d&apos;abord votre fiche Google pour l&apos;activer.{" "}
                      <Link href="/administration/connexions" className="text-accent underline">
                        Réglages › Connexions
                      </Link>
                    </>
                  )}
                </span>
              </span>
            </label>
          </Card>
        </ActionForm>
      ) : (
        <Card>
          <CardTitle>Réponses par note</CardTitle>
          <ul className="space-y-3">
            {LEVEL_KEYS.map((k) => (
              <li key={k} className="text-sm" data-level={k}>
                <span className="font-semibold">{k} ★</span> : {text(k) || "réponse écrite par ALTAIR"}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm">Automatique : {autoOn ? "activé" : "désactivé"}</p>
        </Card>
      )}
    </>
  );
}
