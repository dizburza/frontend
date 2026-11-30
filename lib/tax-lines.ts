import type { TaxLine } from "@/lib/api/organization"

/**
 * Apply a remittance to a line already on screen. The server answers with the
 * stored record, which has no employee name or formatted amounts, so replacing
 * the row with it blanks both. Only what the remittance changed is taken.
 */
export function applyRemittance(
  line: TaxLine,
  updated: Pick<TaxLine, "status" | "remittanceReference">
): TaxLine {
  return { ...line, status: updated.status, remittanceReference: updated.remittanceReference }
}
