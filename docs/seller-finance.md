# Seller Earnings, Payouts & Settlement

All money values are BDT. API amounts are decimal taka, while wallet and ledger persistence uses integer paisa.

## Accounting rules

- A seller earns the order's **gross order total** only after an order is both `completed` and payment status is `paid`. This is applied by the seller order-completion path and the shipment-delivery completion path.
- No platform commission or fee schedule is configured in this application. Therefore the gross order total is credited; do not interpret this as a configurable net-of-commission calculation.
- A deterministic ledger `eventKey` makes earning credits and confirmed refund debits idempotent. The wallet update and ledger insert share a MongoDB transaction.
- Only a refund reported as `refunded` by SSLCommerz reverses a seller earning. A refund that occurs after payout can make available balance negative; future completed-order earnings offset that debit before another payout can be requested. An already-approved payout is also blocked from settlement while the seller has a negative available balance; an admin can reject it to release the reservation.
- Requesting a payout moves money from available to reserved balance. Approval does not move money. Rejection releases the reservation. Marking paid transfers the reservation to the paid-out total and records the transfer reference.
- Payouts are **manual transfers**. The platform does not send bKash, Nagad or bank transfers automatically. An admin must verify the external transfer and then mark the approved payout as paid with its reference.
- The finance ledger is an append-only event history with the originating actor recorded on each event. Wallet summary counters are maintained transactionally alongside ledger entries. Lifetime earnings are gross before refund debits; refund totals are shown separately.

## Seller API

All seller endpoints require a current authenticated seller session.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/sellers/me/earnings` | Available, reserved, lifetime earnings, refunds and paid-out totals |
| GET | `/api/sellers/me/ledger?page=1&limit=25&type=order_earning` | Paginated financial event history |
| GET | `/api/sellers/me/payouts?page=1&limit=20&status=requested` | Seller's payout requests; account destination remains masked |
| POST | `/api/sellers/me/payouts` | Reserve available funds and submit a payout request |

Example request:

```json
{
  "amount": 1250.5,
  "requestKey": "4ad8fb3d-7711-4c77-96ee-7e6aaedcda9d",
  "method": "bkash",
  "accountName": "Seller Account",
  "accountNumber": "01700000000",
  "note": "Monthly settlement"
}
```

For `bank_transfer`, `bankName` is required. The same seller + requestKey + request details return the original payout response; reusing a key with different details returns HTTP 409. A new request cannot reserve more than the current available balance.

Supported methods: `bkash`, `nagad`, `bank_transfer`.

## Admin API

All admin endpoints require a current authenticated admin session.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/admin/payouts?page=1&limit=20&status=requested` | Review payout queue |
| GET | `/api/admin/payouts/:payoutId` | View a payout destination and full audit history |
| PATCH | `/api/admin/payouts/:payoutId` | Approve, reject or mark paid |
| POST | `/api/admin/payouts/reconcile` | Backfill earnings for pre-existing completed + paid orders |

Approve or reject:

```json
{ "action": "approve", "note": "Seller details verified." }
```

```json
{ "action": "reject", "note": "Payout destination could not be verified." }
```

Mark a manually transferred payout as paid:

```json
{
  "action": "mark_paid",
  "note": "External transfer completed.",
  "payoutReference": "BANK-TRANSFER-REFERENCE"
}
```

Reconcile historical completed and paid orders in bounded batches:

```json
{ "limit": 250 }
```

When `hasMore` is true, pass the response's `nextAfterOrderId` as `afterOrderId` in the next request. Reconciliation can be re-run safely; already posted event keys are not credited twice.

## Payout destination protection

The full account number is encrypted with AES-256-GCM before it is stored. Responses for seller and admin payout lists contain only the masked value; the full number is decrypted only for an admin payout detail response. Payout lists and action responses remain masked. A dedicated `PAYOUT_ENCRYPTION_KEY` (at least 32 characters) is recommended and should be configured before the first payout is created. If omitted, the key is purpose-derived from `JWT_SECRET`.

Keep the selected key stable and store it in a secrets manager. Rotating it without decrypting and re-encrypting existing payout destinations makes those destinations unreadable. Key rotation tooling is not part of this module.

## Verification

```bash
npm run typecheck
npm run build
npm test
npm run test:seller-finance:integration
npm run test:integration
```

The integration test requires `MONGODB_TEST_URI` pointing to a MongoDB deployment that supports transactions. Tests use isolated database names and remove their test data.
