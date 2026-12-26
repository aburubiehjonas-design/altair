"use client";
/** Demande d'avoir : fournisseur, établissement et date. */
import { Input, Label, Select } from "@/components/ui/primitives";
import type { CreditRequestProps, DemandeAvoir } from "./avoir-etat";

export function EnteteAvoir({
  d,
  establishments,
  suppliers,
  defaults,
}: { d: DemandeAvoir } & Pick<CreditRequestProps, "establishments" | "suppliers" | "defaults">) {
  const { locked, head, setHead } = d;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <Label htmlFor="cr-sup" required>
          Fournisseur
        </Label>
        <Select
          id="cr-sup"
          disabled={locked}
          value={head.supplierId}
          onChange={(e) => setHead({ ...head, supplierId: e.target.value })}
          required
        >
          <option value="">Choisir un fournisseur…</option>
          {suppliers.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="cr-est" required>
          Établissement
        </Label>
        <Select
          id="cr-est"
          disabled={locked}
          value={head.establishmentId}
          onChange={(e) => setHead({ ...head, establishmentId: e.target.value })}
        >
          {establishments.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="cr-date" required>
          Date de la demande
        </Label>
        <Input
          id="cr-date"
          type="date"
          value={head.requestDate}
          max={defaults.requestDate}
          onChange={(e) => setHead({ ...head, requestDate: e.target.value })}
        />
      </div>
    </div>
  );
}
