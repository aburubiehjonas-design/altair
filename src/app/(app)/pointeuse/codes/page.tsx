import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { PHOTO_MODES, PHOTO_MODE_LABEL, getPhotoMode, getPinPolicy, getQrEnabled, pinList } from "@/lib/services/clock";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../../haccp/ui";
import { pinPolicyAction, removePinAction, setPhotoModeAction, setPinAction, setQrAction } from "../actions";

export const metadata: Metadata = { title: "Codes PIN de pointage" };

export default async function ClockPinsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("clock.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const list = est ? await pinList(s.ctx, est.id) : [];
  const withPin = list.filter((p) => p.hasPin).length;
  const qrOn = est ? await getQrEnabled(s.ctx, est.id) : false;
  const policy = est ? await getPinPolicy(s.ctx, est.id) : { byEmployee: false };
  const photoMode = est ? await getPhotoMode(s.ctx, est.id) : "hasard";
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Codes PIN de pointage"
        description="Le code personnel de 4 à 6 chiffres ouvre la tablette HACCP (la borne de pointage, elle, se passe de code : signature, et photo selon votre réglage). Le code est chiffré : personne ne peut le relire, on peut seulement le remplacer. Après 5 erreurs, il est bloqué 5 minutes."
        actions={<EstablishmentPicker action="/pointeuse/codes" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : !list.length ? (
        <EmptyState title="Aucun salarié actif dans cet établissement">Ajoutez d&apos;abord les salariés dans Équipe.</EmptyState>
      ) : (
        <div className="max-w-3xl space-y-4">
          <Card data-pin-policy>
            <p className="text-[15px] font-semibold text-fg">Qui choisit le code à 4 chiffres ?</p>
            <p className="mt-1 text-sm text-muted">Ce code sert à ouvrir la tablette HACCP. Vous pouvez le fixer vous-même ci-dessous, ou laisser chaque salarié le choisir depuis son profil (Mon profil, sur son téléphone). Dans les deux cas, vous gardez la main pour le remplacer ou le supprimer.</p>
            <ActionForm action={pinPolicyAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="mt-3 flex flex-wrap items-center gap-4 space-y-0">
              <label className="flex items-center gap-2 text-sm"><input type="radio" name="byEmployee" value="0" defaultChecked={!policy.byEmployee} className="h-4 w-4" />Je fixe les codes moi-même</label>
              <label className="flex items-center gap-2 text-sm"><input type="radio" name="byEmployee" value="1" defaultChecked={policy.byEmployee} className="h-4 w-4" />Chaque salarié choisit son code</label>
            </ActionForm>
          </Card>
          <Card data-photo-mode>
            <p className="text-[15px] font-semibold text-fg">Photo à la borne</p>
            <p className="mt-1 text-sm text-muted">La signature est toujours demandée. La CNIL juge excessive une photo à chaque pointage : « Au hasard » (environ 1 fois sur 5) est conseillé.</p>
            <ActionForm action={setPhotoModeAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="mt-3 flex flex-wrap items-center gap-4 space-y-0">
              {PHOTO_MODES.map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm"><input type="radio" name="photoMode" value={m} defaultChecked={photoMode === m} className="h-4 w-4" />{PHOTO_MODE_LABEL[m]}{m === "hasard" ? " (conseillé)" : ""}</label>
              ))}
            </ActionForm>
          </Card>
          <Card data-clock-qr>
            <p className="text-[15px] font-semibold text-fg">Pointage par QR code</p>
            <p className="mt-1 text-sm text-muted">La borne affiche en plus un QR code qui change toutes les 30 secondes. Le salarié le scanne avec son téléphone, connecté à son espace ALTAIR (son compte doit être relié à sa fiche salarié), et pointe sans code PIN. Il faut être devant la borne : une photo du code ne fonctionne plus après 2 minutes.</p>
            <ActionForm action={setQrAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="mt-3 flex flex-wrap items-center gap-3 space-y-0">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" value="1" defaultChecked={qrOn} className="h-5 w-5" />Proposer le pointage par QR code sur la borne</label>
            </ActionForm>
          </Card>
          <p className="text-sm text-muted">{withPin} salarié(s) sur {list.length} ont un code.</p>
          <Card className="min-w-0">
            <ul className="divide-y divide-border">{list.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-3 sm:grid sm:grid-cols-[minmax(0,1fr)_20rem_6.5rem]">
                <div className="min-w-40 flex-1">
                  <p className="font-medium text-fg">{p.name}</p>
                  <p className="text-xs text-muted">{p.team} · {p.hasPin ? <Badge tone={p.locked ? "danger" : "success"}>{p.locked ? "Bloqué (trop d'erreurs)" : "Code actif"}</Badge> : <Badge tone="neutral">Pas de code</Badge>}</p>
                </div>
                <ActionForm action={setPinAction} hidden={{ employeeId: p.id }} submit={p.hasPin ? "Remplacer" : "Créer le code"} reset className="flex items-center gap-2 space-y-0">
                  <input name="pin" data-secret inputMode="numeric" pattern="\d{4,6}" required minLength={4} maxLength={6} autoComplete="off" placeholder="4 à 6 chiffres" aria-label={`Nouveau code de ${p.name}`}
                    className="h-9 w-40 min-w-0 rounded-[10px] border border-border bg-field px-3 font-mono text-sm tracking-widest text-fg shadow-xs placeholder:font-sans placeholder:tracking-normal placeholder:text-muted sm:w-44" />
                </ActionForm>
                {p.hasPin && <ActionForm action={removePinAction} hidden={{ employeeId: p.id }} submit="Supprimer" confirm={`Supprimer le code de ${p.name} ? Il ne pourra plus ouvrir la tablette HACCP.`}
                  className="space-y-0 max-sm:ml-auto" buttonClass="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" />}
              </li>
            ))}</ul>
          </Card>
        </div>
      )}
    </>
  );
}
