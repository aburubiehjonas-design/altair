"use client";
import { useEffect, useRef, useState } from "react";
import { Input, Label, Select } from "@/components/ui/primitives";
import { myDateField } from "@/components/team/my-space/styles";
import { plannedText, shiftsDuring, type PlannedShift } from "@/lib/team/absence-overlap";

/** Type de document et, pour un arrêt de travail, ses dates : le responsable les pose au planning sans les recopier (tour 201). */
export function ChampsDepot({
  categories,
  planned,
}: {
  categories: readonly { code: string; label: string }[];
  /** Ses services publiés à venir. */
  planned: readonly PlannedShift[];
}) {
  const [type, setType] = useState("sante");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    const clear = () => {
      setType("sante");
      setFrom("");
      setTo("");
    };
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, []);
  const end = to || from;
  const busy =
    type === "sante" && from && end >= from
      ? shiftsDuring({ startDate: from, endDate: end, part: "journee" }, planned)
      : [];
  return (
    <div ref={ref} className="space-y-3">
      <div>
        <Label htmlFor="d-cat" required>
          Type de document
        </Label>
        <Select id="d-cat" name="category" required value={type} onChange={(e) => setType(e.target.value)}>
          {categories.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </Select>
      </div>
      {type === "sante" && (
        <div className="grid grid-cols-2 gap-3" data-arret-dates>
          <div className="min-w-0">
            <Label htmlFor="d-du">Arrêté du</Label>
            <Input
              id="d-du"
              name="arretDu"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className={myDateField}
            />
          </div>
          <div className="min-w-0">
            <Label htmlFor="d-au">Au (inclus)</Label>
            <Input
              id="d-au"
              name="arretAu"
              type="date"
              min={from || undefined}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className={myDateField}
            />
          </div>
        </div>
      )}
      <div role="status">
        {busy.length > 0 && (
          <p className="rounded-xl bg-warning/10 px-3 py-2 text-sm text-fg" data-arret-services>
            Vous avez {busy.length > 1 ? "des services prévus" : "un service prévu"} : {plannedText(busy)}. Appelez
            aussi votre responsable, il doit vous remplacer.
          </p>
        )}
      </div>
    </div>
  );
}
