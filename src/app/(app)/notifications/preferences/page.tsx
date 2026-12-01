import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { getPreferences } from "@/lib/services/notification-center";
import { CHANNELS } from "@/lib/notify/catalog";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { phoneAction, removePushAction, testNotificationAction } from "../actions";
import { PrefToggle, PushActivate } from "./client";
import { frDateTime } from "../../idees/ui";

export const metadata: Metadata = { title: "Préférences de notification" };

export default async function PreferencesPage() {
  const s = await requirePage();
  const p = await getPreferences(s.ctx);
  return (
    <>
      <PageHeader eyebrow="Mon espace" title="Mes préférences de notification" description="Choisissez, sujet par sujet, où ALTAIR vous prévient. Vos choix ne valent que pour vous." />
      {!p.mailActive && <Alert tone="info" title="E-mail : aucune boîte Gmail connectée pour l'organisation">Les e-mails attendront qu&apos;un responsable connecte la boîte d&apos;envoi (Équipe › E-mails). La cloche et le push fonctionnent déjà.</Alert>}
      <Card className="mt-4 overflow-x-auto p-0">
        <table className={`${tableClass} [&_th]:whitespace-nowrap max-sm:[&_td:first-child]:min-w-[13rem] max-sm:[&_td:not(:first-child)]:min-w-[7.5rem]`}>
          <thead><tr><th>Sujet</th>{CHANNELS.map((c) => <th key={c.code} title={c.hint}>{c.label}</th>)}</tr></thead>
          <tbody>{p.categories.map((c) => (
            <tr key={c.code}>
              <td><p className="font-semibold text-fg">{c.label}</p><p className="text-xs text-muted">{c.description}</p></td>
              {c.channels.map((ch) => (
                <td key={ch.channel} className="align-middle">
                  {ch.mode === "choice" ? <PrefToggle category={c.code} channel={ch.channel} enabled={ch.enabled} label={`${c.label} : ${CHANNELS.find((x) => x.code === ch.channel)?.label}`} />
                    : ch.mode === "always" ? <Badge tone="neutral" title="Toujours affiché">Toujours</Badge>
                    : ch.mode === "elsewhere" ? <Link href={ch.href!} className="text-xs text-accent hover:underline" title={`Réglé ${ch.where}`}>Réglé {ch.where}</Link>
                    : <span className="text-xs text-muted">—</span>}
                </td>
              ))}
            </tr>
          ))}</tbody>
        </table>
      </Card>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle hint="Gratuit : passe par le service de notification de votre navigateur.">Téléphone et ordinateur (push)</CardTitle>
          {p.pushAvailable ? <PushActivate /> : <p className="text-sm text-muted">Indisponible : la clé de chiffrement du serveur n&apos;est pas configurée.</p>}
          {p.devices.length > 0 && (
            <ul className="mt-3 space-y-2">{p.devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-sm">
                <span><span className="font-medium text-fg">{d.label}</span><span className="block text-xs text-muted">Activé le {frDateTime(d.createdAt)}{d.lastSuccessAt ? ` · dernier envoi ${frDateTime(d.lastSuccessAt)}` : ""}</span></span>
                <ActionForm action={removePushAction} hidden={{ id: d.id }} submit="Retirer" pending="…" className="space-y-1" buttonClass="inline-flex h-8 shrink-0 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-danger hover:text-danger disabled:cursor-not-allowed disabled:opacity-50" />
              </li>
            ))}</ul>
          )}
        </Card>
        <Card>
          <CardTitle hint={p.sms.real ? undefined : "Aucun prestataire SMS n'est choisi : les SMS sont simulés, rien n'est envoyé ni facturé. L'historique montre ce qui serait parti."}>SMS</CardTitle>
          <p className="mb-2 text-sm text-muted">Prestataire : <Badge tone="warning">{p.sms.provider}</Badge></p>
          <ActionForm action={phoneAction} submit="Enregistrer le numéro">
            <div><Label htmlFor="phone">Mon numéro de portable</Label><Input id="phone" name="phone" defaultValue={p.phone ?? ""} placeholder="06 12 34 56 78" inputMode="tel" autoComplete="tel" maxLength={40} /></div>
          </ActionForm>
        </Card>
      </div>

      <Card className="mt-4">
        <CardTitle hint="Une notification d'essai part sur tous vos canaux activés pour « Tests et messages d'ALTAIR ».">Essayer</CardTitle>
        <ActionForm action={testNotificationAction} submit="M'envoyer une notification d'essai" pending="Envoi…" />
      </Card>
    </>
  );
}
