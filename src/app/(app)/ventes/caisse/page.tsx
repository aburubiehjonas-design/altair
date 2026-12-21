import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { cashpadToday, getCashpadSettings } from "@/lib/services/finance/cashpad";
import { CASHPAD_DEFAULT_BASE } from "@/lib/cashpad/client";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  tableClass,
} from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";
import {
  confirmUnitAction,
  disconnectCashpadAction,
  saveCashpadAction,
  syncCashpadAction,
  testCashpadAction,
} from "./actions";

export const metadata: Metadata = { title: "Caisse Cashpad" };
export const dynamic = "force-dynamic";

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

/**
 * Ventes › Caisse (v0.635.2, demande du porteur du 19/12/2026) : la caisse Cashpad de chaque établissement reliée à ALTAIR.
 * Les accès donnés par Cashpad se saisissent ici, établissement par établissement ; chaque clôture arrive ensuite toute
 * seule dans les ventes, que lisent le planning, les stocks, les serveurs et la Finance.
 */
export default async function CashpadPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const configure = hasPermission(s.ctx, "connect.manage");
  const canSync = hasPermission(s.ctx, "sales.import");
  const st = await getCashpadSettings(s.ctx, est.id);
  const ready = st.linked && !!st.amountUnit;
  const today = ready ? await cashpadToday(s.ctx, est.id) : null;
  const status =
    st.linked && !st.amountUnit && st.status !== "error"
      ? { label: "En attente de confirmation", tone: "warning" as const }
      : (STATUS[st.status] ?? STATUS.not_configured!);
  const hidden = { establishmentId: est.id };
  const view = viewOf(s.org);
  const links = [
    { slug: "ventes", href: "/ventes/analyse", label: "Ventes détaillées : produits, heures, services, canaux" },
    { slug: "ventes", href: "/ventes/tickets", label: "Tickets un par un" },
    { slug: "ventes", href: "/ventes/serveurs", label: "Serveurs : chiffre par heure travaillée" },
    { slug: "planning", href: "/planning", label: "Planning : masse salariale en % du chiffre d'affaires" },
    { slug: "masse-salariale", href: "/finance/masse-salariale", label: "Masse salariale prévue et réelle" },
    { slug: "stocks", href: "/stocks/ratio-matiere", label: "Stocks : consommation théorique et coût matière" },
    { slug: "benefice", href: "/finance/benefice", label: "Bénéfice du jour, de la semaine, du mois" },
  ].filter((l) => moduleVisible(l.slug, view));

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Caisse Cashpad"
        description="Votre caisse reliée à ALTAIR : chaque service clôturé arrive tout seul dans vos ventes, puis dans le planning, les stocks et la Finance. Cashpad reste la caisse officielle : ALTAIR ne modifie jamais ses données."
        actions={
          <EstablishmentPicker action="/ventes/caisse" establishments={scope.establishments} selected={est.id} />
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-2">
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
          {st.linked && !st.amountUnit && st.sample && configure && (
            <div className="mb-4 rounded-card border border-warning/40 bg-warning/5 p-4" data-cashpad-unit>
              <p className="mb-1 text-sm font-semibold">Dernière étape : quel est le bon montant ?</p>
              <p className="mb-3 text-sm text-muted">
                {st.sample.label}. Regardez ce chiffre dans votre Cashpad et choisissez le même : ALTAIR saura lire tous
                vos montants (une seule fois).
              </p>
              <div className="flex flex-wrap gap-2">
                <ActionForm
                  action={confirmUnitAction}
                  hidden={{ ...hidden, unit: "eur" }}
                  submit={formatEUR(Money.of(st.sample.eur))}
                  pending="Lecture des ventes…"
                  buttonClass={small}
                />
                <ActionForm
                  action={confirmUnitAction}
                  hidden={{ ...hidden, unit: "cents" }}
                  submit={formatEUR(Money.of(st.sample.cents))}
                  pending="Lecture des ventes…"
                  buttonClass={small}
                />
              </div>
            </div>
          )}
          {st.linked && !st.amountUnit && !st.sample && (
            <div className="mb-3">
              <Alert
                tone="warning"
                title="En attente d'un premier chiffre : Cashpad n'a encore renvoyé aucune vente. Testez à nouveau après un service."
              />
            </div>
          )}
          {st.linked && (
            <div className="mb-4 flex flex-wrap gap-2">
              {ready && canSync && (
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
          )}
          {ready && (
            <p className="mb-4 text-xs text-muted">
              Lecture automatique toutes les heures
              {st.nextSyncAt ? `, prochaine vers ${when(st.nextSyncAt)}` : ""}.
            </p>
          )}
          {configure ? (
            <>
              <ActionForm
                action={saveCashpadAction}
                hidden={hidden}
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
                    <Input
                      id="cp-email"
                      name="email"
                      type="email"
                      required
                      autoComplete="off"
                      defaultValue={st.email ?? ""}
                    />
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
              <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-muted" data-cashpad-guide>
                <li>
                  Écrivez au support Cashpad (<strong className="text-fg">support@cashpad.fr</strong>) ou à votre
                  revendeur : « accès API ventes pour ALTAIR » pour <strong className="text-fg">{est.name}</strong>.
                </li>
                <li>Cashpad vous donne l&apos;identifiant d&apos;installation, un e-mail et une clé API.</li>
                <li>Collez-les ici. Un établissement = ses propres accès.</li>
                <li>ALTAIR lit un vrai montant : choisissez le même que dans votre Cashpad. C&apos;est tout.</li>
              </ol>
            </>
          ) : (
            !st.linked && <Alert tone="info" title="La direction relie la caisse dans Réglages › Connexions." />
          )}
        </Card>

        <div className="min-w-0 space-y-6">
          <Card data-cashpad-today>
            <CardTitle hint="Journée en cours, lue en direct chez Cashpad (non clôturée)">Aujourd&apos;hui</CardTitle>
            {!ready ? (
              <p className="text-sm text-muted">En attente de la clé Cashpad de cet établissement.</p>
            ) : today?.error ? (
              <Alert tone="warning" title={`Donnée manquante : ${today.error}`} />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                  {today!.figures.map((f) => (
                    <FigureCard key={f.key} figure={f} compact />
                  ))}
                </div>
                {today!.payments.length > 0 && (
                  <>
                    <h3 className="mb-2 mt-5 text-sm font-semibold">Encaissements par moyen de paiement</h3>
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                      {today!.payments.map((f) => (
                        <FigureCard key={f.key} figure={f} compact />
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </Card>

          {links.length > 0 && (
            <Card>
              <CardTitle hint="Ces pages lisent les ventes de la caisse, sans rien saisir">
                Où vont vos chiffres
              </CardTitle>
              <ul className="divide-y divide-border">
                {links.map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="flex min-h-12 items-center gap-3 text-sm font-semibold no-underline hover:text-accent"
                    >
                      <span className="flex-1">{l.label}</span>
                      <ChevronRight aria-hidden className="h-4 w-4 text-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {st.closures.length > 0 && (
        <Card className="mt-6" data-cashpad-closures>
          <CardTitle hint="Chaque clôture Cashpad devient un lot de ventes « Caisse Cashpad » (Ventes › Import)">
            Dernières clôtures lues
          </CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}>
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
                {st.closures.map((c) => {
                  const [label, tone] = RESULT[c.result];
                  return (
                    <tr key={c.sequentialId}>
                      <td className="num">n° {c.sequentialId}</td>
                      <td className="num">{c.day ? c.day.split("-").reverse().join("/") : "Donnée manquante"}</td>
                      <td className="num text-right">{pluriel(c.tickets, "ticket")}</td>
                      <td className="num text-right">{formatEUR(Money.of(c.totalTtc))}</td>
                      <td>
                        <Badge tone={tone}>{label}</Badge>
                      </td>
                      <td className="max-w-96 text-xs text-muted">{c.note ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
