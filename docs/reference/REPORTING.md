# Owner reporting dictionary

Filter every view by authorized outlet, local date range, currency and reporting cutoff. Show freshness, definitions, denominators and source links. Never substitute demonstration totals for empty data.

| Metric | Definition and edge case |
|---|---|
| Future booked value | Sum of current confirmed future quotes. Exclude holds and show ranges separately |
| Net sales | Delivered service and product sales less allocated discounts and recognized returns. Exclude tax, tips and unapplied deposits |
| Net sales month by month | Net sales by date of posting in the ledger. The running month is compared with the same days a year earlier. A month before the first record has no value |
| Net sales by outlet | Net sales of the same dates at each outlet, next to the period of equal length just before. An outlet that is not open yet is left out, a closed one stays while it has figures. The sum of the results is shown only to someone who may see margins at every outlet listed |
| Average ticket | Net sales divided by settled sale invoices. Avoid counting split tenders as multiple tickets |
| Staff utilization | Union of hands-on minutes inside working windows divided by staffed minutes net of breaks and leave. Show overtime separately |
| Busy hours | Booked hands-on minutes inside working windows divided by staffed minutes, by day of the week and hour of the outlet's clock, over all days of the range. An hour without anyone on duty has no value |
| Service times | Average of planned minutes and of the time from the first step begun to the last one finished, less pauses, for each service. Finished treatments that began in the range; work that puts an earlier visit right is left out. A treatment under half or over double its planned time is left out and counted apart. A service is named for a change from five treatments on |
| Taken together | Finished visits that began in the range and held both services, for each pair met in three visits or more. The share is that count divided by all such visits with one of the two. The same service twice is no pair, and work that puts an earlier visit right is left out |
| Coming weeks | From now to the end of the 28th day: booked hands-on minutes inside working windows divided by staffed minutes, net of breaks, leave and blocked time, by day. Visits and their value are the future booked value of the same days, at the lower and upper estimate. A day without anyone on duty has no value |
| Chair occupancy | Union of occupied minutes divided by open chair minutes excluding scheduled downtime. Show cleaning time separately |
| No-show rate | No-shows divided by completed visits plus no-shows for resolved visits scheduled in the period |
| Waitlist conversion | Unique offers resulting in confirmed bookings divided by issued offers that have reached a decision or expiry |
| Rebooking | Clients with a new future booking at checkout divided by eligible completed clients |
| 60-day return | First-time clients returning for another completed visit within 60 days divided by first-time clients with 60 full days of observation |
| Contribution | Net sales minus attributable product cost, direct commission and selected variable fees. Flag missing costs rather than replacing them with zero |
| Stock value | Quantity on the shelf of each lot times its purchase price, held and expired lots included. Stock without a purchase price is left out and named |
| Supplier report | Deliveries received at the outlet in the period, by supplier: their purchase cost before returns, the average days from sending an order (or approving it, where sending was not noted) to its first delivery, first deliveries after the expected date out of the orders that had one, and deliveries noted as different from the order. Lines without a cost are left out of the amount and counted. A price change compares the cost of one pack in the first and the last delivery of the period from the same supplier, from 1% on. Orders of which nothing has arrived are not in it |
| Standing still | Stock of a product that was not sold, used or given as a sample for 90 days, and that has been in the outlet for as long |

Display an unavailable indicator for zero denominators. Use explicit credit-note dates with links to original transactions. Avoid publishing small, identifying cohorts. Paginate exports, restrict dimensions to approved fields, neutralize spreadsheet formulas and audit each download.
