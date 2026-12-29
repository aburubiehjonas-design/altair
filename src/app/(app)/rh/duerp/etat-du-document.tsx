/** Document unique : où en est la dernière version, et les quatre nombres du haut. */
import { DUERP_SEND_RULE, DUERP_UPDATE_RULE } from "@/lib/compliance/duerp";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card } from "@/components/ui/primitives";
import { duerpSentAction } from "./actions";
import { workChangeText } from "@/lib/services/compliance/duerp-changements";
import { pluriel } from "@/lib/format/pluriel";
import { small } from "./styles";
import { fr, type Duerp, type Review } from "./duerp-commun";

/** Envoi de la dernière version au service de santé au travail : la date s'y garde, avec un retour en arrière (C06-166). */
function SentLine({ v, manage }: { v: Duerp["versions"][number]; manage: boolean }) {
  return (
    <div className="mt-3 border-t border-border pt-3" data-duerp-sent={v.sentAt ? "oui" : "non"}>
      <p>
        {v.sentAt
          ? `Version ${v.versionNo} envoyée au service de santé au travail, noté le ${v.sentAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.`
          : DUERP_SEND_RULE}
      </p>
      {manage && (
        <ActionForm
          action={duerpSentAction}
          hidden={v.sentAt ? { id: v.id, sent: "non" } : { id: v.id }}
          submit={v.sentAt ? "Annuler cet envoi" : `J'ai envoyé la version ${v.versionNo}`}
          buttonClass={small}
          className="mt-2"
        />
      )}
    </div>
  );
}

/** Où en est le document : jamais publié, modifié depuis, plus d'un an, ou à jour. Le rythme est celui de service-public. */
export function StateCard({ d, review, manage }: { d: Duerp; review: Review; manage: boolean }) {
  const last = d.versions[0];
  const on = last?.publishedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  // L'accueil et la cloche demandaient de relire après un accident, et la page répondait « À jour » (C06-208).
  const reread = d.state === "a_jour" ? review.accident : null;
  const moved = d.state === "a_jour" && !reread ? review.moved : null;
  const work = d.state === "a_jour" && !reread && !moved ? review.work : [];
  const toRead = !!reread || !!moved || !!work.length;
  const state = {
    jamais: {
      title: "Aucune version publiée",
      body: "Un contrôleur demande une version publiée : le brouillon ci-dessous ne suffit pas.",
    },
    a_publier: {
      title: "Modifié depuis la dernière version",
      body: `La version ${last?.versionNo} du ${on} ne contient pas vos derniers changements.`,
    },
    a_relire: { title: "À relire", body: `La version ${last?.versionNo} date du ${on}, il y a plus d'un an.` },
    a_jour: d.counts.toEvaluate
      ? {
          title: "Version publiée, évaluation à finir",
          body: `Version ${last?.versionNo} publiée le ${on}. Reste à évaluer : ${pluriel(d.counts.toEvaluate, "risque")}.`,
        }
      : { title: "À jour", body: `Version ${last?.versionNo} publiée le ${on}.` },
  }[d.state];
  const text = reread
    ? {
        title: "À relire après un accident",
        body: `La version ${last?.versionNo} a été publiée le ${on}. Un accident du travail du ${fr(reread)} a été noté depuis. Ajoutez le risque s'il manque, puis publiez une version, même sans changement : son motif garde la trace de votre relecture.`,
      }
    : moved
      ? {
          title: "À relire après un déménagement",
          body: `La version ${last?.versionNo} du ${on} a été publiée avant le changement d'adresse du ${fr(moved)}. Revoyez les sols, les escaliers, la cuisine et les issues, puis publiez une version.`,
        }
      : work.length
        ? {
            title: "À relire, le travail a changé",
            body: `La version ${last?.versionNo} a été publiée le ${on}. Regardez si ces changements apportent un risque, puis publiez une version, même sans changement.`,
          }
        : state;
  return (
    <div
      className="mb-5"
      data-duerp-state={reread ? "accident" : moved ? "demenagement" : work.length ? "travail" : d.state}
    >
      <Alert tone={d.state === "a_jour" && !toRead && !d.counts.toEvaluate ? "success" : "warning"} title={text.title}>
        <p>{text.body}</p>
        {review.accident && !reread && (
          <p className="mt-1">Un accident du travail du {fr(review.accident)} a aussi été noté depuis cette version.</p>
        )}
        {review.moved && !moved && (
          <p className="mt-1">
            Le restaurant a aussi changé d&apos;adresse le {fr(review.moved)} : revoyez les risques liés aux locaux.
          </p>
        )}
        {review.work.length > 0 && (
          <ul className="mt-1 list-disc pl-5" data-duerp-work>
            {review.work.map((w) => (
              <li key={w.what} className="break-words">
                {workChangeText(w).replace(/^./, (c) => c.toUpperCase())}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-xs">{DUERP_UPDATE_RULE}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {last && (
            <a href={`/rh/duerp/pdf?e=${d.establishment.id}&v=${last.versionNo}`} className={small}>
              Télécharger la version {last.versionNo}
            </a>
          )}
          {manage && d.counts.toEvaluate > 0 && (
            <a href="#evaluer" className={small}>
              Évaluer les risques
            </a>
          )}
          {manage && (d.state !== "a_jour" || toRead) && d.counts.risks > 0 && (
            <a href="#publier" className={small}>
              Publier une version
            </a>
          )}
        </div>
        {last && <SentLine v={last} manage={manage} />}
      </Alert>
    </div>
  );
}
export function Nombres({ d }: { d: Duerp }) {
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="duerp-counts">
      {[
        ["Risques", d.counts.risks],
        ["À évaluer", d.counts.toEvaluate],
        ["Priorité élevée", d.counts.high],
        ["Actions ouvertes", d.counts.openActions],
      ].map(([l, n]) => (
        <Card key={String(l)}>
          <p className="text-xs text-muted">{l}</p>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{n}</p>
          {l === "Actions ouvertes" && d.counts.lateActions > 0 && (
            <p className="mt-1 text-xs font-semibold text-danger" data-late-actions>
              dont {d.counts.lateActions} en retard
            </p>
          )}
        </Card>
      ))}
    </div>
  );
}
