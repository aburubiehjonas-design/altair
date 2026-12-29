import { apercu } from "@/lib/format/apercu";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import type { Metadata } from "next";
import { Fragment } from "react";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getReputationPolicy } from "@/lib/services/marketing/reputation-policy";
import { LEVEL_KEYS, NEVER_AUTO_LEVELS } from "@/lib/services/marketing/avis-auto-commun";
import { brokenPublishedReplies, correctionProgress } from "@/lib/services/marketing/avis-auto-anciens";
import { bulkQueued } from "@/lib/services/marketing/avis-auto-arret";
import { replyHold } from "@/lib/services/marketing/avis-auto-actions";
import { getAutopublish } from "@/lib/services/marketing/review-autopublish";
import { correctPublishedRepliesAction, saveReplyRulesAction } from "@/app/(app)/reputation/google-actions";
import { ArretEnvoi } from "@/app/(app)/reputation/arret-envoi";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "@/app/(app)/scope-data";
import { Stars } from "@/components/ui/stars";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { premierDuMois } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Réponses aux avis" };
const parisWhen = (d: Date) => {
  const f = (o: Intl.DateTimeFormatOptions, x: Date = d) =>
    new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", ...o }).format(x);
  const today = f({ dateStyle: "short" }) === f({ dateStyle: "short" }, new Date());
  return `${today ? "aujourd'hui" : `le ${premierDuMois(f({ day: "numeric", month: "long" }))}`} vers ${f({ hour: "2-digit", minute: "2-digit" })}`;
};
/** Ordre d'affichage : à réécrire (avec raison), à envoyer, en file. */
const rank = (b: { stuck: string | null; pending: boolean; after: string | null }) =>
  b.stuck || !b.after ? 0 : b.pending ? 2 : 1;
const area =
  "min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:min-h-20 lg:text-sm field-sizing-content";
const EXAMPLE: Record<string, string> = {
  "5": "Merci beaucoup {prenom} pour votre avis ! Toute l'équipe de {etablissement} a hâte de vous revoir.",
  "4": "Merci {prenom} pour votre avis ! Nous serons ravis de vous accueillir à nouveau à {etablissement}.",
  "3": "Merci {prenom} pour votre retour. Nous allons travailler sur vos remarques pour faire encore mieux.",
  "2": "Bonjour {prenom}, nous sommes désolés que votre visite n'ait pas été à la hauteur. Merci de nous avoir prévenus.",
  "1": "Bonjour {prenom}, nous sommes sincèrement désolés. Votre avis a été transmis à la direction.",
};

/**
 * Réponses aux avis (v0.329 ; dans Réglages › Modules de la v0.569 à la v0.634, de nouveau sous Marketing › Google depuis
 * la v0.634.8 pour garder le menu Marketing, demande de Jonas du 19/12, délai d'1 h et phrase personnalisée), version simple : une réponse par note de 5 ★ à 1 ★, « Valider »,
 * et une case « Publier toute seule » par note (3 à 5 ★, v0.611.4). Ton, langue, mots interdits, alertes et transmission ne sont plus affichés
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
  const broken = await brokenPublishedReplies(s.ctx, est.id);
  const prog = correctionProgress(broken);
  const stoppable = manage && prog.queued > 0 ? await bulkQueued(s.ctx, est.id, "corrections") : 0;
  const hold = await replyHold(s.ctx);
  const isDemo = !!s.org?.isDemo || auto.isDemo;
  const ready = auto.googleConnected && !!auto.location && !isDemo;
  const levelOn = (k: string) => ready && !auto.pausedReason && auto.levels[k as "5"].enabled;
  const autoOn = LEVEL_KEYS.some(levelOn);
  const negative = (k: string) => (NEVER_AUTO_LEVELS as string[]).includes(k);
  const text = (k: string) => p.effective.levels[Number(k) as 1].template ?? "";
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Réponses aux avis"
        description="Une réponse par note. ALTAIR l'adapte à chaque avis (prénom, ce que le client a aimé ou regretté) et la publie sur Google 1 heure après l'arrivée de l'avis."
        actions={
          <Link
            href={`/reputation?e=${est.id}`}
            className="inline-flex min-h-11 items-center text-sm text-accent underline"
          >
            Voir les avis
          </Link>
        }
      />
      <ChoixRestaurant page="/reputation/reponses" establishments={scope.establishments} selected={est.id} />
      {hold && (
        <div className="mb-4" data-reply-hold={hold.kind}>
          <Alert tone="warning" title={hold.text}>
            {hold.kind === "coupee" && (
              <>
                Vos choix sont gardés.{" "}
                <LienIci href="/administration/connexions" className="underline">
                  Réglages › Connexions
                </LienIci>
              </>
            )}
          </Alert>
        </div>
      )}
      {auto.pausedReason && (
        <div className="mb-4">
          <Alert tone="warning" title={`Automatique en pause : ${auto.pausedReason}`} />
        </div>
      )}
      {broken.length > 0 && (
        <Card className="mb-4" data-broken-replies={broken.length}>
          <CardTitle hint="Ces réponses sont en ligne sur Google avec un marqueur qui n'a pas été remplacé. La correction remplace la réponse publiée, 40 par minute, de 8 h à 22 h (la suite reprend le lendemain à 8 h).">
            {broken.length} réponse{broken.length > 1 ? "s" : ""} publiée{broken.length > 1 ? "s" : ""} à corriger
          </CardTitle>
          <ul className="mb-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3" data-correction-progress>
            <li className="rounded-lg border border-border px-3 py-2">
              <b className="text-lg">{prog.toSend}</b> à envoyer
            </li>
            <li className="rounded-lg border border-border px-3 py-2" data-queued={prog.queued}>
              <b className="text-lg">{prog.queued}</b> en cours d&apos;envoi
              {prog.until && <span className="block text-xs text-muted">fin prévue {parisWhen(prog.until)}</span>}
            </li>
            <li className="rounded-lg border border-border px-3 py-2">
              <b className="text-lg">{prog.manual}</b> à réécrire sur Google
            </li>
          </ul>
          {prog.queued === 0 && prog.toSend === 0 && prog.manual > 0 && (
            <p className="mb-3 text-sm text-warning" data-correction-manual>
              Plus rien ne part tout seul : {prog.manual === 1 ? "cette réponse n'a" : "ces réponses n'ont"} pas pu être
              corrigée{prog.manual > 1 ? "s" : ""} automatiquement (raison sous chacune). Ouvrez l&apos;avis pour
              réécrire la réponse.
            </p>
          )}
          {prog.queued > 0 && prog.toSend === 0 && (
            <p className="mb-3 text-sm text-success" data-correction-running>
              Correction en cours : rien à faire, cette page se met à jour au fil des envois et la carte disparaît quand
              tout est corrigé.
            </p>
          )}
          <ul className="space-y-3">
            {[...broken]
              // Celles qui demandent une action d'abord (raison affichée), puis celles à envoyer, puis celles en file.
              .sort((a, b) => rank(a) - rank(b))
              .slice(0, 5)
              .map((b) => (
                <li key={b.reviewId} className="space-y-1 text-sm" data-broken={b.reviewId}>
                  <p className="flex items-center gap-2">
                    <Stars n={b.rating} /> <span className="font-semibold">{b.author ?? "Client"}</span>
                    <Link href={`/reputation/${b.reviewId}`} className="text-accent underline">
                      Ouvrir
                    </Link>
                    {b.pending && <span className="text-xs text-muted">en cours d&apos;envoi</span>}
                  </p>
                  <p className="text-muted line-through">{apercu(b.before, 160)}</p>
                  {b.stuck ? (
                    <p className="text-warning" data-correction-stuck>
                      Non corrigée automatiquement : {b.stuck} Réponse à réécrire depuis l&apos;avis.
                    </p>
                  ) : (
                    <p>{b.after ? apercu(b.after, 160) : "À corriger directement sur Google (réponse à réécrire)."}</p>
                  )}
                </li>
              ))}
          </ul>
          {manage && prog.toSend > 0 && ready && (
            <ActionForm
              action={correctPublishedRepliesAction}
              hidden={{ establishmentId: est.id }}
              submit={`Tout corriger sur Google (${prog.toSend} réponse${prog.toSend > 1 ? "s" : ""})`}
              pending="Mise en file…"
              confirm={`Remplacer sur Google ${prog.toSend > 1 ? `les ${prog.toSend} réponses publiées` : "la réponse publiée"} par ${prog.toSend > 1 ? "leur" : "sa"} version corrigée ? Envoi en arrière-plan, 40 par minute de 8 h à 22 h.`}
              className="mt-4"
              buttonClass="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10"
            />
          )}
          {stoppable > 0 && <ArretEnvoi estId={est.id} quoi="corrections" n={stoppable} />}
        </Card>
      )}
      {manage ? (
        <ActionForm
          action={saveReplyRulesAction}
          hidden={{
            establishmentId: est.id,
            ...Object.fromEntries(LEVEL_KEYS.map((k) => [`autoWas_${k}`, levelOn(k) ? "on" : ""])),
            [CHAMPS_LUS]: champsLus(Object.fromEntries(LEVEL_KEYS.map((k) => [`text_${k}`, text(k)]))),
          }}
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
                    defaultValue={text(k)}
                    className={area}
                    placeholder={EXAMPLE[k]}
                  />
                  <label
                    className={`mt-1 flex min-h-11 items-center gap-3 text-sm ${ready ? "" : "opacity-60"}`}
                    data-auto-level={k}
                    data-negative={negative(k) || undefined}
                  >
                    <input
                      type="checkbox"
                      name={`auto_${k}`}
                      defaultChecked={levelOn(k)}
                      disabled={!ready}
                      className="h-6 w-6 shrink-0"
                    />
                    {negative(k)
                      ? "Publier toute seule aussi pour cette note, 1\u00a0h après l'avis (sinon ALTAIR la prépare et vous prévient)"
                      : "Publier toute seule, 1\u00a0h après l'avis"}
                  </label>
                  {auto.previews[k as "5"]?.hold.length ? (
                    <p className="mt-1 text-sm text-danger" data-hold={k}>
                      À corriger : {auto.previews[k as "5"].hold[0]}.
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
          <Card data-auto-switch>
            <p className="text-sm text-muted">
              {ready ? (
                "Publiée toute seule : de 8 h à 22 h, 1 heure après l'avis (le temps de la modifier ou de l'annuler depuis l'avis). Jamais pour un avis sensible (facturation, hygiène, allergie…), un avis de 1 à 3 étoiles qui sort des reproches habituels (attente, prix, bruit, goût), un avis de 4 ou 5 étoiles qui raconte un fait inhabituel, ou si la réponse garde un marqueur comme @[Prénom] : vous êtes prévenu et vous la validez. Un avis en anglais, espagnol, italien, allemand, portugais, néerlandais, polonais, russe, chinois, japonais, coréen ou arabe reçoit une réponse dans sa langue, sans relecture sauf fait grave ; dans une autre langue étrangère, elle est en anglais."
              ) : isDemo ? (
                "Organisation de démonstration : rien n'est publié sur Google."
              ) : (
                <>
                  Reliez d&apos;abord votre fiche Google pour publier toute seule.{" "}
                  <LienIci href="/administration/connexions" className="text-accent underline">
                    Réglages › Connexions
                  </LienIci>
                </>
              )}
            </p>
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
          <p className="mt-3 text-sm">
            Publiée toute seule : {autoOn ? `${LEVEL_KEYS.filter(levelOn).join(", ")} ★` : "aucune note"}
          </p>
        </Card>
      )}
    </Fragment>
  );
}
