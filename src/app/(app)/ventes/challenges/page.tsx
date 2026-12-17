import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { challengeRecords, listChallenges } from "@/lib/services/team/challenges";
import { CHALLENGE_METRICS, CHALLENGE_PRESETS, challengeState, scoreText } from "@/lib/team/challenges";
import { todayParis } from "@/lib/web/scope";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  Input,
  Label,
  PageHeader,
  Select,
  tableClass,
} from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { createChallengeAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Challenges des serveurs" };

const fmtDay = (d: string) => d.split("-").reverse().join("/");
const STATE = {
  a_venir: ["À venir", "neutral"],
  en_cours: ["En cours", "success"],
  termine: ["Terminé", "neutral"],
} as const;

export default async function ChallengesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  if (!hasPermission(s.ctx, "team.view"))
    return (
      <>
        <PageHeader eyebrow="ALTAIR Ventes" title="Challenges des serveurs" />
        <Alert
          tone="warning"
          title="Les challenges affichent les ventes de chaque salarié : ils demandent l'accès au module Équipe."
        />
      </>
    );
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const [rows, records] = await Promise.all([
    listChallenges(s.ctx, scope.establishmentIds),
    challengeRecords(s.ctx, scope.establishmentIds),
  ]);
  const canManage = hasPermission(s.ctx, "team.manage");
  const presetCode =
    typeof sp.modele === "string" && CHALLENGE_PRESETS.some((p) => p.code === sp.modele) ? sp.modele : "doubles";
  const preset = CHALLENGE_PRESETS.find((p) => p.code === presetCode)!;
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Challenges des serveurs"
        description="Classements calculés tout seuls depuis les ventes de chaque serveur (caisse), avec objectifs, récompenses, historique et records. Le résultat est envoyé à l'équipe à la fin du challenge."
        actions={
          <Link href="/ventes/serveurs" className="text-sm text-muted hover:text-fg">
            Relier les serveurs aux salariés →
          </Link>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}

      <Card data-challenges>
        <CardTitle hint={`${pluriel(rows.length, "challenge")}`}>Challenges</CardTitle>
        {!rows.length ? (
          <p className="text-sm text-muted">Aucun challenge pour l&apos;instant.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Challenge</th>
                  <th>Établissement</th>
                  <th>Période</th>
                  <th>Indicateur</th>
                  <th>Récompenses</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const st = STATE[challengeState(c, today)];
                  return (
                    <tr key={c.id} data-challenge={c.id}>
                      <td>
                        <Link className="font-medium text-accent hover:underline" href={`/ventes/challenges/${c.id}`}>
                          {c.name}
                        </Link>
                      </td>
                      <td>{c.establishmentName}</td>
                      <td className="whitespace-nowrap">
                        {fmtDay(c.fromDay)} → {fmtDay(c.toDay)}
                      </td>
                      <td>{CHALLENGE_METRICS.find((m) => m.code === c.metric)?.label}</td>
                      <td className="text-xs">
                        {c.rewards.length ? c.rewards.map((r) => `${r.rank}e : ${r.label}`).join(" · ") : "—"}
                      </td>
                      <td>
                        <Badge tone={st[1]}>{st[0]}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="mt-6" data-challenge-records>
        <CardTitle hint="Meilleur score d'un gagnant, parmi les challenges terminés.">Tableau des records</CardTitle>
        {!records.length ? (
          <p className="text-sm text-muted">Les records apparaissent après la fin du premier challenge.</p>
        ) : (
          <ul className="divide-y divide-border">
            {records.map((r) => (
              <li key={`${r.preset}-${r.metric}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>
                  <strong>{r.label}</strong> · {r.holder}
                </span>
                <span className="num">
                  {scoreText(r.metric, r.score)}{" "}
                  <span className="text-xs text-muted">
                    ({r.challenge}, fin le {fmtDay(r.toDay)})
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {canManage && (
        <Card className="mt-6" data-challenge-new>
          <CardTitle hint="Choisissez un modèle, ajustez les mots-clés ou familles de produits si besoin.">
            Nouveau challenge
          </CardTitle>
          <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
            {CHALLENGE_PRESETS.map((p) => (
              <Link
                key={p.code}
                href={`/ventes/challenges?modele=${p.code}`}
                className={`rounded-full border px-3 py-1 font-medium ${p.code === presetCode ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`}
              >
                {p.label}
              </Link>
            ))}
          </div>
          <ActionForm
            key={presetCode}
            action={createChallengeAction}
            hidden={{ preset: presetCode }}
            submit="Créer le challenge"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div>
              <Label htmlFor="c-name">Nom</Label>
              <Input
                id="c-name"
                name="name"
                required
                defaultValue={`${preset.label}${presetCode === "perso" ? "" : ` — ${new Intl.DateTimeFormat("fr-FR", { month: "long" }).format(new Date(`${today}T12:00:00Z`))}`}`}
              />
            </div>
            <div>
              <Label htmlFor="c-est">Établissement</Label>
              <Select id="c-est" name="establishmentId" defaultValue={scope.establishmentIds[0]}>
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="c-metric">Indicateur</Label>
              <Select id="c-metric" name="metric" defaultValue={preset.metric}>
                {CHALLENGE_METRICS.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="c-target">Objectif collectif (facultatif)</Label>
              <Input
                id="c-target"
                name="targetValue"
                inputMode="decimal"
                placeholder="ex. 300 (quantité) ou 5000 (€)"
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="c-kw">Mots-clés dans le nom du produit</Label>
              <Input
                id="c-kw"
                name="keywords"
                defaultValue={preset.keywords.join(", ")}
                placeholder="ex. double, magnum (vide = tous les produits)"
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="c-cat">Familles (catégories de caisse)</Label>
              <Input
                id="c-cat"
                name="categories"
                defaultValue={preset.categories.join(", ")}
                placeholder="ex. dessert"
              />
            </div>
            <div>
              <Label htmlFor="c-from">Du</Label>
              <Input id="c-from" name="fromDay" type="date" required defaultValue={monthStart} />
            </div>
            <div>
              <Label htmlFor="c-to">Au (inclus)</Label>
              <Input id="c-to" name="toDay" type="date" required defaultValue={monthEnd} />
            </div>
            <div>
              <Label htmlFor="c-r1">Récompense du 1er</Label>
              <Input id="c-r1" name="reward1" placeholder="ex. 200 €" />
            </div>
            <div>
              <Label htmlFor="c-r2">Récompense du 2e</Label>
              <Input id="c-r2" name="reward2" placeholder="ex. 100 €" />
            </div>
            <div>
              <Label htmlFor="c-r3">Récompense du 3e</Label>
              <Input id="c-r3" name="reward3" placeholder="facultatif" />
            </div>
          </ActionForm>
          <p className="mt-3 text-xs text-muted">
            Une prime en argent est un élément de salaire (cotisations et impôt) : faites valider son traitement par
            votre expert-comptable ou votre cabinet de paie. ALTAIR ne la verse pas.
          </p>
        </Card>
      )}
    </>
  );
}
