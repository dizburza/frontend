import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { applyRemittance } from "../lib/tax-lines"
import type { TaxLine } from "../lib/api/organization"

describe("applyRemittance", () => {
  it("keeps the name and amounts and takes only the new status and reference", () => {
    const line = {
      id: "1",
      employeeName: "Amina Hassan",
      taxFormatted: "27272.727",
      status: "computed",
      remittanceReference: null,
    } as unknown as TaxLine

    const next = applyRemittance(line, { status: "remitted", remittanceReference: "RRR-1" })

    assert.equal(next.employeeName, "Amina Hassan")
    assert.equal(next.taxFormatted, "27272.727")
    assert.equal(next.status, "remitted")
    assert.equal(next.remittanceReference, "RRR-1")
  })
})
