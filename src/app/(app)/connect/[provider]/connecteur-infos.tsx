/** Page d'un connecteur : ce qui est lu, ce qui est gardé, ce qui manque. */
import { VERIFICATION_LABEL } from "@/lib/integrations/registry";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { type Connecteur } from "./connecteur-commun";

/** Source de la vérification : le nom du site suffit, l'adresse complète est dans « Détails techniques ». */
const sourceText = (s: string) => s.replace(/https?:\/\/([^\s/;,)]+)[^\s;)]*/g, "$1");

export function InfosConnecteur({ d }: { d: Connecteur }) {
  return (
    <div className="grid min-w-0 content-start gap-6">
      <Portee def={d.def} />

      <DonneesGardees d={d} />

      {d.mapping.length > 0 && <Correspondance d={d} />}
    </div>
  );
}

function Portee({ def }: Pick<Connecteur, "def">) {
  return (
    <Card>
      <CardTitle>Ce qu&apos;ALTAIR lit et écrit</CardTitle>
      {/* Audit Marketing MK-24 : l'essentiel en mots simples, les détails techniques repliés. */}
      <dl className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-muted">Données</dt>
        <dd>{def.dataScope}</dd>
        <dt className="text-muted">Sans connexion</dt>
        <dd>{def.fallback ?? "Aucune solution de secours pour l'instant"}</dd>
      </dl>
      <details className="mt-3 text-xs" data-tech-details>
        <summary className="cursor-pointer text-muted">Détails techniques</summary>
        <dl className="mt-2 grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-3 gap-y-1.5">
          <dt className="text-muted">Service utilisé</dt>
          <dd>{def.officialApi}</dd>
          <dt className="text-muted">Accès</dt>
          <dd>{def.auth}</dd>
          <dt className="text-muted">Vérification</dt>
          <dd>
            {VERIFICATION_LABEL[def.verification]} le {def.checkedOn.split("-").reverse().join("/")} ·{" "}
            {sourceText(def.source)}
          </dd>
        </dl>
        {def.docsUrl && (
          <a
            href={def.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`${buttonClass("secondary", "sm")} mt-3`}
          >
            Documentation officielle ↗
          </a>
        )}
      </details>
    </Card>
  );
}

function DonneesGardees({ d }: { d: Connecteur }) {
  return (
    <Card>
      <CardTitle>Données récupérées</CardTitle>
      {d.held.length ? (
        <ul className="space-y-1 text-sm" data-held>
          {d.held.map((h) => (
            <li key={`${h.establishmentName}-${h.label}`}>
              {h.establishmentName} · {h.label} : <strong>{h.count}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Aucune donnée de ce service n&apos;est conservée dans ALTAIR.</p>
      )}
      {d.missing.length > 0 && (
        <>
          <h3 className="mt-4 text-meta font-semibold text-fg">Données manquantes</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-xs" data-missing>
            {d.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function Correspondance({ d }: { d: Connecteur }) {
  return (
    <Card>
      <CardTitle
        hint={
          d.def.provider === "google_account"
            ? "ALTAIR n'écrit sur Google que ce que vous avez validé, ou réglé pour partir tout seul."
            : "Lecture seule : rien n'est écrit chez l'éditeur."
        }
      >
        Correspondance des données
      </CardTitle>
      <ul className="divide-y divide-border" data-mapping>
        {d.mapping.map((m) => (
          <li key={m.from} className="py-3 text-sm [overflow-wrap:anywhere] first:pt-0 last:pb-0">
            <p>
              <span className="text-muted">{m.from}</span> <span aria-hidden>→</span>
              <span className="sr-only"> devient </span> <strong className="font-semibold">{m.to}</strong>
            </p>
            {m.note && <p className="mt-1 text-xs text-muted">{m.note}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
