import { createWorkflow } from "./workflow.mjs";

const fail = (code, message = code) => { throw Object.assign(new Error(message), { code }); };
const text = (value, limit = 200) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) fail("invalid_input", "Invalid text");
  return value.trim();
};
const integer = (value, maximum) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) fail("invalid_input", "Invalid quantity or amount");
  return value;
};
const fields = {
  "/api/admin/product": [["title", "price"], ["example"]],
  "/api/admin/slot": [["title", "capacity"], ["example"]],
  "/api/order": [["customer", "slotId", "lines"], []],
  "/api/admin/status": [["id", "revision", "status"], []],
  "/api/admin/remove-examples": [[], []],
};

export function createShopWorkflow({ store, orders, capacity, context, currency, formatMoney, createCatalogueQuery }) {
  const run = createWorkflow(store, "shop-commands", context);
  const content = async () => await store.read(context, "shop-content") ?? { products: [], slots: [], customers: [] };
  if (typeof createCatalogueQuery !== "function") fail("invalid_input", "A catalogue query factory is required");
  const offers = createCatalogueQuery({ source: { async readOffers(scope) {
    if (scope.organisationId !== context.organisationId) fail("forbidden");
    return (await content()).products.map(row => ({ id: row.id, revision: row.revision, kind: "product",
      title: row.title, unitPrice: row.unitPrice }));
  } } });
  const products = async () => {
    const result = [];
    let cursor, pages = 0;
    do {
      if (++pages > 100 || result.length >= 10000) fail("unavailable", "Catalogue pagination exceeded its bound");
      const page = await offers.list(context, { kind: "product", language: "en", limit: 100, ...(cursor ? { cursor } : {}) });
      result.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return result;
  };
  const updateContent = (operation, key, payload, update) => store.change(context, "shop-content", operation, key, payload, current => {
    const state = current ?? { products: [], slots: [], customers: [] };
    const result = update(state);
    return { state, result };
  });
  return {
    async change(path, value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) fail("invalid_input");
      const { requestId, ...input } = value;
      if (!Object.hasOwn(fields, path)) fail("not_found");
      const [required, optional] = fields[path];
      if (required.some(key => !Object.hasOwn(input, key)) || Object.keys(input).some(key => ![...required, ...optional].includes(key))
          || Object.hasOwn(input, "example") && typeof input.example !== "boolean") fail("invalid_input");
      return run(requestId, { path, input }, async command => {
        if (path === "/api/admin/product") {
          const unitPrice = { amountMinor: integer(input.price, 100000000), currency };
          return updateContent("product", requestId, input, state => {
            if (state.products.length >= 10000) fail("conflict", "Catalogue product limit reached");
            const product = { id: requestId, revision: 1, title: text(input.title, 120), unitPrice, example: Boolean(input.example) };
            state.products.push(product);
            return { id: product.id };
          });
        }
        if (path === "/api/admin/slot") {
          const maximum = integer(input.capacity, 10000), title = text(input.title, 160);
          await capacity.defineResource(context, requestId, { id: "collection-" + requestId, kind: "occurrence", capacity: maximum });
          return updateContent("slot", requestId, input, state => {
            const slot = { id: requestId, title, resourceId: "collection-" + requestId, example: Boolean(input.example) };
            state.slots.push(slot);
            return { id: slot.id };
          });
        }
        if (path === "/api/order") {
          const { slot, customer, lines } = await command.step("offer", async () => {
            const current = await content(), slot = current.slots.find(row => row.id === input.slotId);
            if (!slot) fail("not_found", "Choose a collection slot");
            const customer = text(input.customer, 120);
            if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 30) fail("invalid_input");
            const seen = new Set();
            const lines = [];
            for (const line of input.lines) {
              if (!line || typeof line !== "object" || Array.isArray(line) || Object.keys(line).length !== 3
                  || !["productId", "quantity", "revision"].every(key => Object.hasOwn(line, key)) || seen.has(line.productId)) fail("invalid_input", "Invalid or repeated product");
              const product = await offers.get(context, { id: text(line.productId), language: "en" });
              if (product.kind !== "product" || product.unitPrice.currency !== currency) fail("invalid_input", "A product offer in the shop currency is required");
              if (product.revision !== integer(line.revision, Number.MAX_SAFE_INTEGER)) fail("conflict", "A product offer changed. Reload the prices.");
              seen.add(line.productId);
              lines.push({ itemId: product.id, title: product.title, quantity: integer(line.quantity, 99), unitPrice: product.unitPrice });
            }
            return { slot, customer, lines };
          });
          const held = await capacity.hold(context, requestId, { resourceId: slot.resourceId,
            window: { kind: "occurrence", occurrenceId: slot.id }, quantity: 1,
            expiresAt: new Date(Date.parse(command.startedAt) + 10 * 60 * 1000).toISOString(), reference: requestId });
          await capacity.confirm(context, requestId, held.id);
          await updateContent("customer", requestId, { customer }, state => {
            const row = { id: "customer-" + requestId, name: customer };
            state.customers.push(row);
            return row;
          });
          try {
            const order = await orders.create(context, requestId, { customerId: "customer-" + requestId, lines, reference: held.id });
            return { reference: order.id, total: formatMoney(order.total.amountMinor, order.total.currency, "en") };
          } catch (error) {
            if (["conflict", "invalid_input", "not_found"].includes(error.code)) await capacity.release(context, requestId, held.id);
            throw error;
          }
        }
        if (path === "/api/admin/status") {
          const order = await orders.get(context, text(input.id));
          const result = await orders.transition(context, requestId, { id: order.id, revision: input.revision, status: input.status });
          if (result.status === "cancelled") await capacity.release(context, requestId, order.reference);
          return result;
        }
        if (path === "/api/admin/remove-examples") {
          return updateContent("removeExamples", requestId, {}, state => {
            state.products = state.products.filter(row => !row.example);
            state.slots = state.slots.filter(row => !row.example);
            return { removed: true };
          });
        }
        fail("not_found");
      });
    },
    async catalogue() {
      const current = await content();
      return {
        currency,
        products: (await products()).map(row => ({ _id: row.id, revision: row.revision, title: row.title, price: row.unitPrice.amountMinor,
          unitPrice: row.unitPrice, example: current.products.find(item => item.id === row.id)?.example ?? false,
          formattedPrice: formatMoney(row.unitPrice.amountMinor, row.unitPrice.currency, "en") })),
        slots: await Promise.all(current.slots.map(async row => ({ _id: row.id, title: row.title, example: row.example,
          remaining: (await capacity.availability(context, row.resourceId, { kind: "occurrence", occurrenceId: row.id })).available }))),
      };
    },
    async listOrders() {
      const current = await content();
      return Promise.all((await orders.list(context)).map(async row => {
        const allocation = await capacity.get(context, row.reference);
        const slot = current.slots.find(item => item.id === allocation.window.occurrenceId);
        return { _id: row.id, revision: row.revision, status: row.status,
          customer: current.customers.find(item => item.id === row.customerId)?.name ?? "Removed customer",
          collection: slot?.title ?? "Removed collection programme", lines: row.lines, total: row.total,
          formattedTotal: formatMoney(row.total.amountMinor, row.total.currency, "en") };
      }));
    },
    async exportAll() {
      return { format: 1, organisationId: context.organisationId, requiresQuiescence: true,
        content: await store.exportAll(context, "shop-content"),
        commands: await store.exportAll(context, "shop-commands"),
        capacity: await capacity.exportAll(context), orders: await orders.exportAll(context) };
    },
  };
}
