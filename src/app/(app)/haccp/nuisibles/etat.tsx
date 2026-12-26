/** Nuisibles : alertes du contrat et chiffres des passages. */
import { Alert, Card } from "@/components/ui/primitives";
import { conseilContrat } from "@/lib/haccp/hors-pack";
import { pluriel } from "@/lib/format/pluriel";
import { fr, type Contrat, type Suivi } from "./commun";

/** Contrat absent, échu ou bientôt à renouveler, passage en retard. */
export function Alertes({ o, c, canManage }: { o: Suivi; c: Contrat; canManage: boolean }) {
  return (
    <>
      {!c && (
        <Alert tone="warning" title="Aucun contrat enregistré">
          {conseilContrat("absent", "prestataire", canManage)}
          {canManage && (
            <a href="#contrat" className="flex min-h-11 w-fit items-center font-semibold underline">
              Ajouter le contrat
            </a>
          )}
        </Alert>
      )}
      {o.late && (
        <Alert tone="danger" title={`Passage prévu vers le ${fr(o.nextDue)} : en retard`}>
          Appelez le prestataire, puis notez le passage ci-dessous.
        </Alert>
      )}
      {o.contractEndsSoon && (
        <Alert tone="warning" title={`Contrat à renouveler avant le ${fr(c?.endsOn ?? null)}`}>
          {conseilContrat("bientot", "prestataire", canManage)}
        </Alert>
      )}
      {o.contractExpired && (
        <Alert tone="danger" title={`Contrat échu le ${fr(c?.endsOn ?? null)}`}>
          {conseilContrat("echu", "prestataire", canManage)}
        </Alert>
      )}
    </>
  );
}

/** Passages sur 12 mois, avec activité, et prochain passage. */
export function Chiffres({ o, c }: { o: Suivi; c: Contrat }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Card>
        <p className="text-xs font-medium text-muted">Passages sur 12&nbsp;mois</p>
        <p className="num mt-2 text-h2 font-bold leading-none tracking-tight text-fg">
          {c?.visitsPerYear ? o.last12Contract : o.last12}
          {c?.visitsPerYear ? (
            <span className="text-sm font-medium tracking-normal text-muted"> / {c.visitsPerYear} prévus</span>
          ) : null}
        </p>
        {c?.visitsPerYear && o.last12 > o.last12Contract ? (
          <p className="mt-1.5 text-xs text-muted">
            et {pluriel(o.last12 - o.last12Contract, "intervention ponctuelle", "interventions ponctuelles")}
          </p>
        ) : null}
      </Card>
      <Card>
        <p className="text-xs font-medium text-muted">Avec activité</p>
        <p
          className={`num mt-2 text-h2 font-bold leading-none tracking-tight ${o.withActivity ? "text-danger" : "text-fg"}`}
        >
          {o.withActivity}
        </p>
      </Card>
      <Card className="max-sm:col-span-2">
        <p className="text-xs font-medium text-muted">Prochain passage</p>
        <p className="num mt-2 text-sm font-bold tracking-tight sm:text-lg text-fg">
          {o.nextDue ? (
            <>
              {/* Au plus étroit, la date se coupe avant l'année, jamais au milieu. */}
              {fr(o.nextDue).slice(0, 6)}
              <wbr />
              {fr(o.nextDue).slice(6)}
            </>
          ) : (
            "Donnée manquante"
          )}
        </p>
      </Card>
    </div>
  );
}
