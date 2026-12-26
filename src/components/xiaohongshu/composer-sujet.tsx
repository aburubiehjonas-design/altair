import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { EVENTS, KINDS, euros } from "@/lib/xiaohongshu/rules";
import { chip, type ComposerProps } from "./composer-commun";
import type { Redaction } from "./composer-etat";

type Props = { r: Redaction; p: ComposerProps };

/** Plat, et son nom chinois quand ALTAIR ne le connaît pas. */
function ChoixPlat({ r, p }: Props) {
  const { dish, dishId, setDishId, ownZh, setOwnZh, load, dishPhoto } = r;
  const { dishes } = p;
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor="xhs-dish">Plat, repris de vos fiches techniques</Label>
        <Select
          id="xhs-dish"
          value={dishId}
          onChange={(e) => {
            const d = dishes.find((x) => x.id === e.target.value);
            setDishId(e.target.value);
            setOwnZh("");
            load({ kind: "plat", dish: d, zh: "" }, dishPhoto(d));
          }}
        >
          {dishes.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.price ? `, ${euros(d.price, "fr")}` : ""}
            </option>
          ))}
        </Select>
      </div>
      {dish && !dish.zh && (
        <div>
          <Label htmlFor="xhs-zh">Nom du plat en chinois</Label>
          <Input
            id="xhs-zh"
            lang="zh"
            value={ownZh}
            maxLength={20}
            aria-describedby="xhs-zh-help"
            onChange={(e) => {
              setOwnZh(e.target.value);
              load({ kind: "plat", zh: e.target.value }, dishPhoto(dish));
            }}
          />
          <p id="xhs-zh-help" className="mt-1 text-xs text-muted">
            ALTAIR ne connaît pas encore ce nom. Écrivez-le une fois, il sera gardé. Vide : le nom français est utilisé.
          </p>
        </div>
      )}
    </div>
  );
}

/** Menu en cours, repris de Menus. */
function ChoixMenu({ r, p }: Props) {
  const { menuId, setMenuId, load } = r;
  return (
    <div className="mt-4 max-w-md">
      <Label htmlFor="xhs-menu">Menu</Label>
      <Select
        id="xhs-menu"
        value={menuId}
        onChange={(e) => {
          setMenuId(e.target.value);
          load({ kind: "menu", menuId: e.target.value });
        }}
      >
        {p.menus.map((m) => (
          <option key={m.id} value={m.id}>
            {m.subject.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Soirée : laquelle, quel jour, à quelle heure. */
function ChoixSoiree({ r, p }: Props) {
  const { event, setEvent, load } = r;
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <div>
        <Label htmlFor="xhs-event">Soirée</Label>
        <Select
          id="xhs-event"
          value={event.code}
          onChange={(e) => {
            const v = { ...event, code: e.target.value };
            setEvent(v);
            load({ kind: "soiree", event: v });
          }}
        >
          {EVENTS.map((e) => (
            <option key={e.code} value={e.code}>
              {e.fr.charAt(0).toUpperCase() + e.fr.slice(1)}
            </option>
          ))}
        </Select>
      </div>
      {(["day", "time"] as const).map((k) => (
        <div key={k}>
          <Label htmlFor={`xhs-event-${k}`}>{k === "day" ? "Jour de la soirée" : "Début"}</Label>
          <Input
            id={`xhs-event-${k}`}
            type={k === "day" ? "date" : "time"}
            min={k === "day" ? p.today : undefined}
            value={event[k]}
            onChange={(e) => {
              const v = { ...event, [k]: e.target.value };
              setEvent(v);
              load({ kind: "soiree", event: v });
            }}
          />
        </div>
      ))}
    </div>
  );
}

/** Fermeture : du, au. */
function ChoixFermeture({ r, p }: Props) {
  const { closure, setClosure, load } = r;
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      {(["from", "to"] as const).map((k) => (
        <div key={k}>
          <Label htmlFor={`xhs-close-${k}`}>{k === "from" ? "Fermé du" : "au (compris)"}</Label>
          <Input
            id={`xhs-close-${k}`}
            type="date"
            min={k === "from" ? p.today : closure.from}
            value={closure[k]}
            onChange={(e) => {
              const v = { ...closure, [k]: e.target.value };
              if (v.to < v.from) v.to = v.from;
              setClosure(v);
              load({ kind: "fermeture", closure: v });
            }}
          />
        </div>
      ))}
    </div>
  );
}

/** De quoi parle la publication. Chaque choix propose un nouveau texte. */
export function CarteSujet({ r, p }: Props) {
  const { kind, setKind, dish, load, dishPhoto } = r;
  const { dishes, menus } = p;
  return (
    <Card>
      <CardTitle>De quoi parlez-vous ?</CardTitle>
      <div role="group" aria-label="Sujet" className="flex flex-wrap gap-2">
        {KINDS.filter((k) => (k.code !== "plat" || dishes.length) && (k.code !== "menu" || menus.length)).map((k) => (
          <button
            key={k.code}
            type="button"
            aria-pressed={kind === k.code}
            className={chip(kind === k.code)}
            onClick={() => {
              setKind(k.code);
              load({ kind: k.code }, k.code === "plat" ? dishPhoto(dish) : undefined);
            }}
          >
            {k.label}
          </button>
        ))}
      </div>
      {kind === "plat" && <ChoixPlat r={r} p={p} />}
      {kind === "menu" && <ChoixMenu r={r} p={p} />}
      {kind === "soiree" && <ChoixSoiree r={r} p={p} />}
      {kind === "fermeture" && <ChoixFermeture r={r} p={p} />}
    </Card>
  );
}
