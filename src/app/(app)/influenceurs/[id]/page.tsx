import type { Metadata } from "next";
import Link from "next/link";
import QRCode from "qrcode";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { InfluenceError, getInfluencer, influencerQrUrl } from "@/lib/services/influencers";
import { PLATFORM_LABELS, STATUS_LABELS, STATUS_TONES } from "@/lib/influence/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { archiveAction, statusAction, updateInfluencerAction, walkInAction } from "../actions";
import { CopyField } from "../copy-field";

export const metadata: Metadata = { title: "Influenceur" };

const small = "inline-flex h-10 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-2 disabled:opacity-50";

/** Fiche d'un influenceur (v0.383) : son QR code, ce qui est offert, le contenu publié et les résultats. */
export default async function InfluencerPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const r = await getInfluencer(s.ctx, id).catch((e) => { if (e instanceof InfluenceError) notFound(); throw e; });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const url = influencerQrUrl(r.qrToken);
  const qr = await QRCode.toString(url, { type: "svg", margin: 1 });
  return (
    <>
      <PageHeader eyebrow={`Influenceurs · ${PLATFORM_LABELS[r.platform]}`} title={r.name}
        actions={<Badge tone={STATUS_TONES[r.status]}>{STATUS_LABELS[r.status]}</Badge>} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card>
          <CardTitle>QR code</CardTitle>
          <div className="mx-auto w-52 rounded-xl bg-white p-3" role="img" aria-label={`QR code de ${r.name}`} dangerouslySetInnerHTML={{ __html: qr }} />
          <p className="mt-3 text-center text-sm">Code en salle : <span className="font-mono text-lg font-bold">{r.code}</span></p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <a href={`/influenceurs/${r.id}/qr`} download className={small}>Télécharger</a>
            {r.profileUrl && <a href={r.profileUrl} target="_blank" rel="noopener noreferrer" className={small}>Profil</a>}
          </div>
          <div className="mt-3"><CopyField value={url} label="Lien du QR code" /></div>
          <dl className="mt-5 grid grid-cols-3 gap-2 text-center" data-influencer-result>
            <div className="rounded-lg bg-surface-2/60 p-2"><dt className="text-xs text-muted">Scans</dt><dd className="text-xl font-bold tabular-nums">{r.result.scans}</dd></div>
            <div className="rounded-lg bg-surface-2/60 p-2"><dt className="text-xs text-muted">Personnes</dt><dd className="text-xl font-bold tabular-nums">{r.result.people}</dd></div>
            <div className="rounded-lg bg-surface-2/60 p-2"><dt className="text-xs text-muted">Venus</dt><dd className="text-xl font-bold tabular-nums">{r.result.walkIns}</dd></div>
          </dl>
          {r.offerValue !== null && (
            <p className="mt-3 text-center text-xs text-muted">
              Coût par personne : <b className="text-fg">{r.result.costPerPerson ?? "Donnée manquante"}</b> · par venu : <b className="text-fg">{r.result.costPerWalkIn ?? "Donnée manquante"}</b>
            </p>
          )}
          {manage && r.status !== "annule" && (
            <div className="mt-4 flex justify-center gap-2">
              <ActionForm action={walkInAction} hidden={{ id: r.id, delta: "1" }} submit="+1 venu" pending="…" className="space-y-0" buttonClass={small} />
              {r.result.walkIns > 0 && <ActionForm action={walkInAction} hidden={{ id: r.id, delta: "-1" }} submit="−1" pending="…" className="space-y-0" buttonClass={small} />}
            </div>
          )}
        </Card>
        <Card>
          <CardTitle>Collaboration</CardTitle>
          {manage ? (
            <ActionForm action={updateInfluencerAction} hidden={{ id: r.id }} submit="Enregistrer">
              <div className="grid gap-3 sm:grid-cols-2">
                <div><Label htmlFor="i-name">Nom</Label><Input id="i-name" name="name" defaultValue={r.name} maxLength={80} /></div>
                <div><Label htmlFor="i-prof">@compte ou lien</Label><Input id="i-prof" name="profile" defaultValue={r.profileUrl ?? (r.handle ? `@${r.handle}` : "")} /></div>
                <div><Label htmlFor="i-visit">Date de visite</Label><Input id="i-visit" name="visitOn" type="date" defaultValue={r.visitOn ?? ""} /></div>
                <div><Label htmlFor="i-val">Valeur offerte (€)</Label><Input id="i-val" name="offerValue" inputMode="decimal" defaultValue={r.offerValue ? r.offerValue.replace(/\.?0+$/, "").replace(".", ",") : ""} placeholder="80" /></div>
              </div>
              <div><Label htmlFor="i-offer">Offert</Label><Input id="i-offer" name="offer" defaultValue={r.offer} maxLength={200} placeholder="Menu dégustation pour 2" /></div>
              <div><Label htmlFor="i-content">Lien du contenu publié</Label><Input id="i-content" name="contentUrl" type="url" defaultValue={r.contentUrl ?? ""} placeholder="https://www.instagram.com/p/…" /></div>
            </ActionForm>
          ) : (
            <dl className="space-y-2 text-sm">
              <div><dt className="text-muted">Visite</dt><dd>{r.visitOn ?? "—"}</dd></div>
              <div><dt className="text-muted">Offert</dt><dd>{r.offer || "—"}</dd></div>
            </dl>
          )}
          {r.contentUrl && <p className="mt-3 text-sm"><a href={r.contentUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent hover:underline">Voir le contenu publié</a></p>}
          {manage && (
            <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
              {r.status === "annule"
                ? <ActionForm action={statusAction} hidden={{ id: r.id, status: "a_contacter" }} submit="Reprendre" className="space-y-0" buttonClass={small} />
                : <ActionForm action={statusAction} hidden={{ id: r.id, status: "annule" }} submit="Annuler" className="space-y-0" buttonClass={small} />}
              {r.status === "prevu" && <ActionForm action={statusAction} hidden={{ id: r.id, status: "venu" }} submit="Venu" className="space-y-0" buttonClass={small} />}
              <ActionForm action={archiveAction} hidden={{ id: r.id }} submit="Supprimer" confirm={`Supprimer ${r.name} ? Son QR code ne marchera plus.`} className="space-y-0"
                buttonClass="inline-flex h-10 items-center rounded-[10px] px-3 text-sm text-danger hover:bg-danger/5" />
            </div>
          )}
        </Card>
      </div>
      {r.days.length > 0 && (
        <Card className="mt-5">
          <CardTitle>Scans par jour</CardTitle>
          <ul className="divide-y divide-border text-sm">
            {r.days.map((d) => (
              <li key={d.day} className="flex justify-between py-2 tabular-nums">
                <span>{new Date(`${d.day}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Paris" })}</span>
                <span className="text-muted">{d.scans} scans · {d.people} pers.</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="mt-6"><Link href="/influenceurs" className="text-sm text-muted hover:text-fg">← Tous les influenceurs</Link></p>
    </>
  );
}
