# Shop Ordering

## Purpose and facilities
A small local shop catalogue with quantities, orders, collection-slot capacity and order status. Prices are whole minor units, formatted by the money component. Records are persisted through the records component.

Facilities: product catalogue, collection slots, orders and fulfilment status.

## Scenarios and presentation
A bakery takes orders for Saturday collection. A community produce stall assigns a limited number of orders to each collection window. Customers pay when collecting; no payment account is required.

## User inputs
Choose the shop name, currency, data-file name and demonstration or live-content mode. Shop administration uses `SHOP_ADMIN_TOKEN`; demonstration mode permits local administration without a token.

## Integration
The `records` slot supplies `openRecords`. The `money` slot supplies `installedSettings` and `formatMoney`. Both use their declared public server entry modules.

## Infrastructure
One Node 26.5 process on the owner's computer and a browser. The server binds to 127.0.0.1. No mail, payment service, hosted database or automatic account setup.

## Verification
Untested evaluation publication. No application builds or successful integration evidence are claimed.

## Updates and removal
The `data/` runtime folder is preserved by compatible updates. Export records before removal or provider migration. Product and collection-slot snapshots remain in each order.
