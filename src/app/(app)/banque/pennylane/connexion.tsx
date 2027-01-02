/** Page Pennylane : état de la connexion, clé et déconnexion. */
import { PENNYLANE_KINDS } from "@/lib/pennylane/client";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { disconnectAction, saveTokenAction, syncAction, testAction } from "./actions";
import { cleBientotFinie } from "@/lib/pennylane/fin-de-cle";
import { pluriel } from "@/lib/format/pluriel";
import { d, small, STATUS, when, type PennylaneOverview } from "./pennylane-commun";
import { GuideCle } from "./cle-guide";

type Hidden = { establishmentId: string };

export function Connexion({
  o,
  connected,
  configure,
  manage,
  hidden,
  today,
}: {
  o: PennylaneOverview;
  connected: boolean;
  configure: boolean;
  manage: boolean;
  hidden: Hidden;
  today: string;
}) {
  // Audit Finance F-04 : « lecture seule » seulement quand Pennylane a refusé une écriture avec ce jeton.
  const st =
    o.settings.status === "connected" && o.settings.readOnlyToken
      ? { label: "Connecté, lecture seule", tone: "warning" as const }
      : (STATUS[o.settings.status] ?? STATUS.not_configured!);

  return (
    <Card className="min-w-0">
      <CardTitle hint={o.settings.lastSyncAt ? `Dernière lecture : ${when(o.settings.lastSyncAt)}` : "Jamais lu"}>
        Connexion{" "}
        <Badge tone={st.tone} className="ml-2">
          {st.label}
        </Badge>
      </CardTitle>
      {o.settings.companyName && (
        <p className="mb-2 text-sm">
          Société Pennylane : <strong>{o.settings.companyName}</strong>
          {o.settings.tokenHint && <span className="text-muted"> · clé …{o.settings.tokenHint}</span>}
        </p>
      )}
      {o.settings.lastError && (
        <div className="mb-3">
          <Alert tone="danger" title={o.settings.lastError} />
        </div>
      )}
      {connected && o.settings.readOnlyToken && (
        <div className="mb-3">
          <Alert
            tone="warning"
            title="Cette clé ne permet pas de contester ni de marquer payée. Créez-en une avec « Factures fournisseurs » en « Lecture et écriture » et remplacez-la ici."
          />
        </div>
      )}
      {connected && cleBientotFinie(o.settings.tokenSavedAt, today) && (
        <div className="mb-3" data-token-expiry>
          <Alert
            tone="warning"
            title={`Clé enregistrée le ${d(o.settings.tokenSavedAt)} : si elle dure 12 mois, elle s'arrête bientôt. Créez-en une nouvelle dans Pennylane et remplacez-la ici.`}
          />
        </div>
      )}
      <DernieresLectures o={o} />
      {connected && manage && (
        <div className="mb-3 flex flex-wrap gap-2">
          <ActionForm
            action={syncAction}
            hidden={hidden}
            submit="Lire Pennylane maintenant"
            pending="Lecture de Pennylane…"
            className="space-y-2"
          />
          {configure && (
            <ActionForm
              action={testAction}
              hidden={hidden}
              submit="Tester l'accès"
              pending="Test…"
              className="space-y-2"
              buttonClass={small}
            />
          )}
        </div>
      )}
      {configure ? (
        <CleEtDeconnexion o={o} connected={connected} hidden={hidden} />
      ) : (
        <p className="text-sm text-muted">La direction relie Pennylane dans Réglages › Connexions.</p>
      )}
    </Card>
  );
}

/** Ce que chaque lecture a rapporté, ou pourquoi elle a échoué. */
function DernieresLectures({ o }: { o: PennylaneOverview }) {
  if (!Object.keys(o.settings.lastSync).length) return null;
  return (
    <ul className="mb-3 space-y-1 text-xs">
      {PENNYLANE_KINDS.map((k) => {
        const x = o.settings.lastSync[k.kind];
        return x ? (
          <li key={k.kind} className={x.error ? "text-warning" : "text-muted"}>
            {k.label} : {x.error ? x.error : `${pluriel(x.count, "lue")}${x.truncated ? " (liste incomplète)" : ""}`}
          </li>
        ) : null;
      })}
    </ul>
  );
}

function CleEtDeconnexion({ o, connected, hidden }: { o: PennylaneOverview; connected: boolean; hidden: Hidden }) {
  return (
    <>
      <ActionForm
        action={saveTokenAction}
        hidden={hidden}
        submit={connected ? "Remplacer la clé" : "Connecter Pennylane"}
        pending="Connexion à Pennylane…"
        reset
      >
        <Label htmlFor="pl-token" required>
          Clé d&apos;accès Pennylane (appelée « token » dans Pennylane)
        </Label>
        <Input
          id="pl-token"
          name="token"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          placeholder={connected ? "Nouvelle clé : remplace l'ancienne" : "Collez la clé ici"}
        />
      </ActionForm>
      <GuideCle />
      {(o.settings.hasToken || o.counts.suppliers + o.counts.customers + o.counts.transactions > 0) && (
        <div className="mt-4 space-y-2 border-t border-border pt-4">
          <p className="text-xs text-muted">
            Déconnecter efface la clé <strong>et tout ce qu&apos;ALTAIR a lu dans Pennylane</strong> pour cet
            établissement (factures fournisseurs, factures clients, transactions). Rien n&apos;est supprimé dans
            Pennylane. La même société reliée plus tard : tout est relu, et vos choix reviennent (catégories, « ne pas
            payer », réparations).
            {o.settings.status === "error" && (
              <>
                {" "}
                <strong>Clé expirée ? Remplacez-la ci-dessus, sans déconnecter.</strong>
              </>
            )}
          </p>
          <ActionForm
            action={disconnectAction}
            hidden={hidden}
            submit="Déconnecter Pennylane et effacer les pièces lues"
            pending="Déconnexion…"
            className="space-y-2"
            buttonClass={`${small} text-danger hover:border-danger`}
            confirm="Déconnecter Pennylane ? La clé et toutes les pièces lues dans Pennylane seront effacées d'ALTAIR. Rien n'est supprimé dans Pennylane."
          />
        </div>
      )}
    </>
  );
}
