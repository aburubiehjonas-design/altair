import { controleSaisie } from "@/lib/team/controle-saisie";

/** Durée et points à vérifier, sous les horaires en cours de saisie (tour 234). Rappel : rien n'est bloqué. */
export function ControleSaisie(p: {
  v: Parameters<typeof controleSaisie>[0];
  semaine?: Parameters<typeof controleSaisie>[1];
}) {
  const { duree, points } = controleSaisie(p.v, p.semaine);
  return (
    <div role="status" className="col-span-full text-sm empty:hidden" data-controle-saisie>
      {duree && <p className="text-muted">{duree}</p>}
      {points.map((x) => (
        <p key={x} className="font-medium text-warning">
          {x}
        </p>
      ))}
    </div>
  );
}
