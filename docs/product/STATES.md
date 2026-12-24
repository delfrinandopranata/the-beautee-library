# State transitions and ownership

| Aggregate | Valid progression | Recovery or exception |
|---|---|---|
| Quote | proposed → accepted → consumed | expiry or material change produces another version |
| Reservation | held → confirmed → arrived → in service → completed | held → expired, held or confirmed → cancelled, confirmed → no-show after policy check |
| Stage | planned → active → complete | active → paused → active. Reassignment needs permissions and a capacity check |
| Station | ready → occupied → cleaning → ready | fault or overdue reset blocks new use |
| Tender | pending → verified → applied | failed, disputed or refunded through separate linked records |
| Invoice | draft → issued → partially paid → settled | credit note and linked reversal for posted changes |
| Waitlist | waiting → offered → claimed | expiry or decline releases offer and advances fairly |
| Photo | private → approved derivative → published | withdrawal immediately restricts access and starts removal |
| Package visit | available → reserved → used | release once on eligible cancellation |

The reservation owns time, the service record owns actual work and the invoice owns money. Payment receipt alone cannot start treatment. Treatment completion alone cannot establish payment. An appointment can have more than one invoice adjustment or partial refund.

Transition commands accept actor, outlet context, target, expected version and retry key. Confirm staff scope, guard the allowed transition, write the event and save the response atomically. Resolve duplicates from the stored result. Deny unexpected backward transitions. Correct posted transactions with new linked events.

## Appointment with a deposit

Reception sees the held visit as awaiting payment. A verified provider event or authorized manual reconciliation supplies the payment reference. If the hold is live and all prerequisites hold, confirm once. Otherwise record unmatched funds and an exception. A pending deposit is neither earned sales nor a guarantee of attendance.
