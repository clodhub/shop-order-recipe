# Shop Ordering evaluation

This is unreviewed software. No tests or application builds have been run.

1. Select the shop name, currency, data-file name and mode through the recipe questions.
2. Resolve and install the recipe with `memory-records` in `records` and `money` in `money`.
3. Use Node 26.5 or later in the 26 release line. Run `node shop.mjs` in the installed application.
4. Open `http://localhost:8080`. Choose quantities and a collection slot, then place an example order.
5. Open Shop administration to add products and collection slots, view orders and mark them ready, collected or cancelled.
6. Export records before removal or provider migration.

Prices are entered as whole minor units: 450 is 4.50 for euros or pounds, but 450 for yen. Changing currency does not convert existing prices or orders. Use a fresh data-file name when changing currency.

## Real content

Remove the marked example products and slots before choosing live-content mode. Supply a real shop name and set `SHOP_ADMIN_TOKEN` to at least 24 characters. Enter the token in Shop administration; it is not saved in browser storage.

The server remains local to this computer. `PORT` selects another port between 1024 and 65535. Live-content mode is not a production-readiness claim.

No card details are collected. Taxes, delivery, stock control, public hosting, online payment, email and multiple server processes are not included. Capacity is orders per collection slot, not item quantity.
