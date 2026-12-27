import { PhoneTable } from "@/components/ui/phone-table";
import { LienIci } from "@/components/ui/lien-ici";
import { ChevronRight } from "lucide-react";
import { Money, formatEUR } from "@/lib/finance";
import { closurePending, type cashpadToday, type getCashpadSettings } from "@/lib/services/finance/cashpad";
import { CASHPAD_DEFAULT_BASE } from "@/lib/cashpad/client";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import {
  disconnectCashpadAction,
  rereadClosureAction,
  saveCashpadAction,
  syncCashpadAction,
  testCashpadAction,
} from "./actions";

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  connected: { label: "Reliée", tone: "success" },
  pending_verification: { label: "En attente", tone: "warning" },
  error: { label: "En erreur", tone: "danger" },
  not_configured: { label: "Non reliée", tone: "neutral" },
  disabled: { label: "Déconnectée", tone: "neutral" },
};
const RESULT = {
  imported: ["Ajoutée aux ventes", "success"],
  skipped: ["Rien de nouveau", "neutral"],
  refused: ["Refusée", "danger"],
} as const;
const when = (x: Date) =>
  x.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-10";

type Settings = Awaited<ReturnType<typeof getCashpadSettings>>;
type Est = { id: string; name: string };

/** Accès de l'établissement : état, lecture, essai, saisie de la clé. */
export function ConnectionCard({
  est,
  st,
  configure,
  canSync,
}: {
  est: Est;
  st: Settings;
  configure: boolean;
  canSync: boolean;
}) {
  const status = STATUS[st.status] ?? STATUS.not_configured!;
  return (
    <Card className="min-w-0" data-cashpad-connection>
      <CardTitle hint={st.lastSyncAt ? `Dernière lecture : ${when(st.lastSyncAt)}` : "Jamais lue"}>
        {est.name}{" "}
        <Badge tone={status.tone} className="ml-2">
          {status.label}
        </Badge>
      </CardTitle>
      {st.lastError && (
        <div className="mb-3">
          <Alert tone="danger" title={st.lastError} />
        </div>
      )}
      {st.linked && (
        <p className="mb-3 text-sm text-muted">
          Installation <strong className="text-fg">{st.installationId}</strong> · {st.email}
          {st.tokenHint && <> · clé …{st.tokenHint}</>}
        </p>
      )}
      {st.linked && st.sample && (
        <p className="mb-3 text-sm text-muted" data-cashpad-sample>
          Vérification : {st.sample.label} = <strong className="text-fg">{formatEUR(Money.of(st.sample.eur))}</strong>{" "}
          TTC. Ce chiffre doit être le même dans votre Cashpad.
        </p>
      )}
      {st.linked && <Gestures id={est.id} configure={configure} canSync={canSync} />}
      {st.linked && (
        <p className="mb-4 text-xs text-muted">
          Lecture automatique toutes les heures
          {st.nextSyncAt ? `, prochaine vers ${when(st.nextSyncAt)}` : ""}.
        </p>
      )}
      {configure ? (
        <>
          <AccessForm id={est.id} st={st} />
          <Guide name={est.name} />
        </>
      ) : (
        !st.linked && <Alert tone="info" title="La direction relie la caisse dans Réglages › Connexions." />
      )}
    </Card>
  );
}

function Gestures({ id, configure, canSync }: { id: string; configure: boolean; canSync: boolean }) {
  const hidden = { establishmentId: id };
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {canSync && (
        <ActionForm
          action={syncCashpadAction}
          hidden={hidden}
          submit="Lire Cashpad maintenant"
          pending="Lecture de Cashpad…"
        />
      )}
      {configure && (
        <ActionForm
          action={testCashpadAction}
          hidden={hidden}
          submit="Tester l'accès"
          pending="Test…"
          buttonClass={small}
        />
      )}
      {configure && (
        <ActionForm
          action={disconnectCashpadAction}
          hidden={hidden}
          submit="Déconnecter"
          pending="Déconnexion…"
          buttonClass={small}
          confirm="Déconnecter Cashpad pour cet établissement ? La clé est effacée ; les ventes déjà importées restent."
        />
      )}
    </div>
  );
}

function AccessForm({ id, st }: { id: string; st: Settings }) {
  return (
    <ActionForm
      action={saveCashpadAction}
      hidden={{ establishmentId: id }}
      submit={st.linked ? "Mettre à jour les accès" : "Relier Cashpad"}
      pending="Connexion à Cashpad…"
      reset
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="cp-install" required>
            Identifiant d&apos;installation
          </Label>
          <Input
            id="cp-install"
            name="installationId"
            required
            autoComplete="off"
            spellCheck={false}
            defaultValue={st.installationId ?? ""}
          />
        </div>
        <div>
          <Label htmlFor="cp-email" required>
            E-mail de l&apos;accès API
          </Label>
          <Input id="cp-email" name="email" type="email" required autoComplete="off" defaultValue={st.email ?? ""} />
        </div>
        <div>
          <Label htmlFor="cp-token" required={!st.linked}>
            Clé API
          </Label>
          <Input
            id="cp-token"
            name="token"
            type="password"
            required={!st.linked}
            autoComplete="off"
            spellCheck={false}
            placeholder={st.linked ? "Vide = garder la clé actuelle" : "Collez la clé ici"}
          />
        </div>
        <div>
          <Label htmlFor="cp-base">Adresse du serveur (si Cashpad en donne une)</Label>
          <Input
            id="cp-base"
            name="baseUrl"
            autoComplete="off"
            spellCheck={false}
            placeholder={CASHPAD_DEFAULT_BASE}
            defaultValue={st.baseUrl && st.baseUrl !== CASHPAD_DEFAULT_BASE ? st.baseUrl : ""}
          />
        </div>
      </div>
    </ActionForm>
  );
}

function Guide({ name }: { name: string }) {
  return (
    <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-muted" data-cashpad-guide>
      <li>
        Écrivez au support Cashpad (<strong className="text-fg">support@cashpad.fr</strong>) ou à votre revendeur : «
        accès API ventes pour ALTAIR » pour <strong className="text-fg">{name}</strong>.
      </li>
      <li>Cashpad vous donne l&apos;identifiant d&apos;installation, un e-mail et une clé API.</li>
      <li>Collez-les ici. Un établissement = ses propres accès.</li>
      <li>ALTAIR lit un vrai montant : choisissez le même que dans votre Cashpad. C&apos;est tout.</li>
    </ol>
  );
}

/** Journée en cours lue chez Cashpad ; null tant que la caisse n'est pas reliée. */
export function TodayCard({ today }: { today: Awaited<ReturnType<typeof cashpadToday>> | null }) {
  return (
    <Card data-cashpad-today>
      <CardTitle hint="Journée en cours, lue en direct chez Cashpad (non clôturée)">Aujourd&apos;hui</CardTitle>
      {!today ? (
        <p className="text-sm text-muted">En attente de la clé Cashpad de cet établissement.</p>
      ) : today.error ? (
        <Alert tone="warning" title={`Donnée manquante : ${today.error}`} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {today.figures.map((f) => (
              <FigureCard key={f.key} figure={f} compact />
            ))}
          </div>
          {today.payments.length > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-sm font-semibold">Encaissements par moyen de paiement</h3>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                {today.payments.map((f) => (
                  <FigureCard key={f.key} figure={f} compact />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </Card>
  );
}

export function LinksCard({ links }: { links: { href: string; label: string }[] }) {
  return (
    <Card>
      <CardTitle hint="Ces pages lisent les ventes de la caisse, sans rien saisir">Où vont vos chiffres</CardTitle>
      <ul className="divide-y divide-border">
        {links.map((l) => (
          <li key={l.href}>
            <LienIci
              href={l.href}
              className="flex min-h-12 items-center gap-3 text-sm font-semibold no-underline hover:text-accent"
            >
              <span className="flex-1">{l.label}</span>
              <ChevronRight aria-hidden className="h-4 w-4 text-muted" />
            </LienIci>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ClosuresCard({
  estId,
  closures,
  canReread,
}: {
  estId: string;
  closures: Settings["closures"];
  canReread: boolean;
}) {
  return (
    <Card className="mt-6" data-cashpad-closures>
      <CardTitle hint="Chaque clôture devient un lot de ventes « Caisse Cashpad ». Une clôture refusée est relue chaque jour.">
        Dernières clôtures lues
      </CardTitle>
      <div className="overflow-x-auto">
        <PhoneTable className={tableClass}>
          <thead>
            <tr>
              <th>Clôture</th>
              <th>Jour</th>
              <th className="text-right">Tickets</th>
              <th className="text-right">Total TTC</th>
              <th>Résultat</th>
              <th>Détail</th>
            </tr>
          </thead>
          <tbody>
            {closures.map((c) => {
              const [label, tone] = c.absent
                ? (["Import annulé", "neutral"] as const)
                : c.result !== "refused" && c.missed
                  ? (["Incomplète", "warning"] as const)
                  : RESULT[c.result];
              return (
                <tr key={c.sequentialId}>
                  <td className="num">n° {c.sequentialId}</td>
                  <td className="num">{c.day ? c.day.split("-").reverse().join("/") : "Donnée manquante"}</td>
                  <td className="num text-right">{pluriel(c.tickets, "ticket")}</td>
                  <td className="num text-right">{formatEUR(Money.of(c.totalTtc))}</td>
                  <td>
                    <Badge tone={tone}>{label}</Badge>
                  </td>
                  <td className="col-span-full max-w-96 text-xs text-muted">
                    {c.note ?? ""}
                    {canReread && (closurePending(c) || c.absent) && (
                      <ActionForm
                        action={rereadClosureAction}
                        hidden={{ establishmentId: estId, sequentialId: String(c.sequentialId) }}
                        submit="Relire"
                        pending="Lecture…"
                        className="mt-2"
                        buttonClass={small}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </PhoneTable>
      </div>
    </Card>
  );
}
