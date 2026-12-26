/** Prélèvements laboratoire : ce qui presse et les chiffres. */
import { Alert, Card } from "@/components/ui/primitives";
import { conseilContrat } from "@/lib/haccp/hors-pack";
import { fr, type Contrat, type Suivi } from "./commun";

/** Contrat absent, à renouveler ou échu, passage en retard. */
export function Alertes({ o, c, canManage }: { o: Suivi; c: Contrat; canManage: boolean }) {
  return (
    <>
      {!c && (
        <Alert tone="warning" title="Aucun contrat enregistré">
          {conseilContrat("absent", "laboratoire", canManage)}
          {canManage && (
            <a href="#contrat" className="flex min-h-11 w-fit items-center font-semibold underline">
              Ajouter le contrat
            </a>
          )}
        </Alert>
      )}
      {o.late && (
        <Alert tone="danger" title={`Passage prévu vers le ${fr(o.nextDue)} : en retard`}>
          Appelez le laboratoire, puis notez le passage.
        </Alert>
      )}
      {o.contractEndsSoon && (
        <Alert tone="warning" title={`Contrat à renouveler avant le ${fr(c?.endsOn ?? null)}`}>
          {conseilContrat("bientot", "laboratoire", canManage)}
        </Alert>
      )}
      {o.contractExpired && (
        <Alert tone="danger" title={`Contrat échu le ${fr(c?.endsOn ?? null)}`}>
          {conseilContrat("echu", "laboratoire", canManage)}
        </Alert>
      )}
    </>
  );
}

/** Passages de l'année, non-conformités et prochain passage. */
export function Chiffres({ o, c }: { o: Suivi; c: Contrat }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Card>
        <p className="text-xs font-medium text-muted">Passages sur 12&nbsp;mois</p>
        <p className="num mt-2 text-h2 font-bold leading-none tracking-tight text-fg">
          {o.last12}
          {c?.visitsPerYear ? (
            <span className="text-sm font-medium tracking-normal text-muted"> / {c.visitsPerYear} prévus</span>
          ) : null}
        </p>
      </Card>
      <Card>
        <p className="text-xs font-medium text-muted">Non conformes</p>
        <p
          className={`num mt-2 text-h2 font-bold leading-none tracking-tight ${o.nonConform ? "text-danger" : "text-fg"}`}
        >
          {o.nonConform}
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
