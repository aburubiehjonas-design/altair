import type { Elsewhere as Place } from "@/lib/help/access";
import { CopyLink } from "@/app/sur-ordinateur/copy-link";
import { buttonClass } from "@/components/ui/primitives";

/** Geste permis à ce compte, mais que l'application des stores n'ouvre pas : dire où le faire, avec l'adresse à copier. */
export function Elsewhere({ place }: { place: Place }) {
  return (
    <div data-elsewhere>
      <p className="text-sm leading-relaxed text-fg">
        Cette page ne s&apos;ouvre pas dans cette application.{" "}
        {place.app
          ? `Ouvrez l'application ${place.app}, ou cette adresse dans votre navigateur :`
          : "Ouvrez cette adresse sur votre ordinateur :"}
      </p>
      <p className="my-3 break-all rounded-xl border border-dashed border-border px-3 py-3 text-center text-sm font-semibold">
        {place.url.replace(/^https?:\/\//, "")}
      </p>
      <CopyLink url={place.url} className={`${buttonClass("secondary")} w-full`} />
    </div>
  );
}
