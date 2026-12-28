# Salon checkout and reconciliation

## Example in whole rupiah

The client accepts a Rp300,000 service, buys Rp50,000 of retail product, receives a Rp20,000 service discount, has a verified Rp100,000 deposit and leaves a Rp10,000 tip. This example assumes no tax or service charge purely for the arithmetic. Configure actual rates and recognition with the salon's advisers.

| Measure | IDR |
|---|---:|
| Service net of discount | 280,000 |
| Retail | 50,000 |
| Earned sales | 330,000 |
| Tip owed to team | 10,000 |
| Invoice with tip | 340,000 |
| Deposit applied | 100,000 |
| Due at checkout | 240,000 |

At deposit receipt debit cash or payment clearing 100,000 and credit customer deposit liability 100,000. At service settlement debit deposit liability 100,000 and current tender 240,000. Credit service revenue 280,000, retail revenue 50,000 and tips payable 10,000. Post actual product costs separately. Clear merchant settlements against bank receipts and fees using unique statement identifiers.

## Commission example

If the approved commission rate is 30% on net service sales only, the commission pool is Rp84,000. A 70/30 split produces Rp58,800 and Rp25,200. Preserve the rate and participant weights on the visit. Assign indivisible remainders in descending fractional order with stable ID ties. Reverse only affected commission on refund. Show tips as a separate line. Examples do not set employment terms.

## Controls

- Price variants, add-ons and extra time on the server. Show differences before extending treatment. An approval is bound to the specific version.
- Verify merchant receipt independently from client screenshots. Store provider reference, matching merchant, currency, gross amount, reviewer and timestamp. Do not store card details. Only settle a split tender after every component is verified.
- Distinguish unpaid voids from posted refunds. Cap cumulative refunds at collected value less prior successful and reserved refunds. Repeated attempts share an operation key. A provider timeout is pending, never automatic success.
- A bill that is not paid in full ends in one of two ways: it is voided after every payment went back, or the rest is written off as a bad debt with a reason. Both take two people.
- Cash that settles a ringgit bill is rounded to the nearest 5 sen. The difference has its own account and shows on the receipt.
- Money that arrives after a bill was settled or voided is kept apart for the client until it is given back.
- Manual journals and changes to one's own earnings are posted only after a second person approves them. Someone without a colleague who may approve does both, and the record says so. Nobody sets a commission rate for themselves while such a colleague exists.
- Automatic checks through a payment provider are off. `apps/api/src/modules/finance/provider.ts` holds the interface and the one place to connect a provider. Its answer may inform the person who checks, but only the verify action settles money. There is no public callback address.
- A client can say that a deposit was sent. That is stored as a pending deposit event for finance to check. It is not money: it confirms nothing, does not extend the hold and is left out of every total.
- Protect prepaid and gift value with a liability ledger. Review local policy before enabling issuance. An entitlement booked for a future appointment remains reserved until use or eligible cancellation.
- Expected cash equals opening float plus cash received less change, cash refunds and paid-outs plus cash-ins. Exclude digital tenders. Store counted balance, discrepancy, explanation and approval.
