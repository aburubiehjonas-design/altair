import { holidayDeliveryWarning } from "@/lib/purchasing/holiday-delivery";

/** Sous une date de livraison : prévient quand elle tombe un jour férié. La zone reste en place pour être lue à voix haute. */
export function HolidayDelivery({ date }: { date: string | null | undefined }) {
  const text = holidayDeliveryWarning(date);
  return (
    <div role="status">
      {text && (
        <p className="mt-1 text-xs text-warning" data-holiday-delivery>
          {text}
        </p>
      )}
    </div>
  );
}
