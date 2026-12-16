import assert from "node:assert/strict";

const context = { organisationId: "example-shop", actorId: "shop-server", permissions: ["catalogue:read"] };
const product = (id = "bread") => ({ id, revision: 1, kind: "product", title: "Example bread", unitPrice: { amountMinor: 450, currency: "EUR" } });
const service = () => ({ id: "visit", revision: 2, kind: "service", title: "Example visit",
  options: [{ id: "hour", durationMinutes: 60, price: { amountMinor: 6000, currency: "EUR" } }] });
const refusal = code => error => error?.code === code;

export const cases = {
  async "the factory returns the exported service class"(module) {
    const options = { source: { readOffers: async () => [product()] } };
    const query = module.createCatalogueQuery(options);
    assert.ok(query instanceof module.CatalogueQuery);
    assert.ok(Object.isFrozen(query));
    assert.deepEqual(await new module.CatalogueQuery(options).get(context, { id: "bread", language: "en" }), product());
    assert.throws(() => module.createCatalogueQuery({}), refusal("invalid_input"));
  },
  async "product and service prices remain distinct"(module) {
    const query = module.createCatalogueQuery({ source: { readOffers: async () => [product(), service()] } });
    assert.deepEqual(await query.get(context, { id: "bread", language: "en" }), product());
    assert.deepEqual(await query.get(context, { id: "visit", language: "en" }), service());
    assert.deepEqual(await query.list(context, { kind: "product", language: "en", limit: 100 }), { items: [product()], nextCursor: null });
  },
  async "trusted scope and language reach the injected source"(module) {
    const calls = [];
    const query = module.createCatalogueQuery({ source: { readOffers: async (...args) => { calls.push(args); return [product()]; } } });
    await query.get(context, { id: "bread", language: "es-es" });
    assert.deepEqual(calls[0][0], context);
    assert.equal(calls[0][1], "es-ES");
    assert.ok(calls[0][2].signal instanceof AbortSignal);
  },
  async "permission failures never call the source"(module) {
    let calls = 0;
    const query = module.createCatalogueQuery({ source: { readOffers: async () => { calls++; return []; } } });
    await assert.rejects(query.get(null, { id: "bread", language: "en" }), refusal("unauthorised"));
    await assert.rejects(query.list({ ...context, permissions: [] }, { kind: "product", language: "en", limit: 10 }), refusal("forbidden"));
    assert.equal(calls, 0);
  },
  async "closed requests and quantity bounds are enforced"(module) {
    const query = module.createCatalogueQuery({ source: { readOffers: async () => [] } });
    for (const input of [
      { kind: "product", language: "en", limit: 0 }, { kind: "product", language: "en", limit: 101 },
      { kind: "stock", language: "en", limit: 10 }, { kind: "product", language: "en", limit: 10, stock: true },
    ]) await assert.rejects(query.list(context, input), refusal("invalid_input"));
    await assert.rejects(query.get(context, { id: "bread", language: "English language" }), refusal("invalid_input"));
    await assert.rejects(query.get(context, { id: "bread", language: "en" }), refusal("not_found"));
  },
  async "pagination is stable and bound to scope, query and current offers"(module) {
    let rows = [product("c"), product("a"), product("b")];
    const query = module.createCatalogueQuery({ source: { readOffers: async () => rows } });
    const input = { kind: "product", language: "en", limit: 2 };
    const first = await query.list(context, input);
    assert.deepEqual(first.items.map(row => row.id), ["a", "b"]);
    const second = await query.list(context, { ...input, cursor: first.nextCursor });
    assert.deepEqual(second.items.map(row => row.id), ["c"]);
    assert.equal(second.nextCursor, null);
    for (const changed of [{ ...input, language: "es" }, { ...input, kind: "service" }, { ...input, limit: 1 }]) {
      await assert.rejects(query.list(context, { ...changed, cursor: first.nextCursor }), refusal("conflict"));
    }
    await assert.rejects(query.list({ ...context, organisationId: "other-shop" }, { ...input, cursor: first.nextCursor }), refusal("conflict"));
    rows = [...rows, product("d")];
    await assert.rejects(query.list(context, { ...input, cursor: first.nextCursor }), refusal("conflict"));
  },
  async "invalid and unavailable sources fail rather than return empty success"(module) {
    for (const value of [null, [product(), product()], [{ ...product(), unitPrice: { amountMinor: 1.5, currency: "EUR" } }],
      [{ ...product(), stock: 5 }], [{ ...service(), options: [{ id: "hour", durationMinutes: 0, price: { amountMinor: 10, currency: "EUR" } }] }]]) {
      const query = module.createCatalogueQuery({ source: { readOffers: async () => value } });
      await assert.rejects(query.get(context, { id: "bread", language: "en" }), refusal("unavailable"));
    }
    const query = module.createCatalogueQuery({ source: { readOffers: async () => { throw new Error("Offline"); } } });
    await assert.rejects(query.list(context, { kind: "product", language: "en", limit: 10 }), refusal("unavailable"));
  },
  async "query results and source records are isolated"(module) {
    const rows = [product()];
    const query = module.createCatalogueQuery({ source: { readOffers: async () => rows } });
    const found = await query.get(context, { id: "bread", language: "en" });
    found.unitPrice.amountMinor = 1;
    assert.equal((await query.get(context, { id: "bread", language: "en" })).unitPrice.amountMinor, 450);
    assert.deepEqual(rows, [product()]);
    assert.equal("create" in query, false);
    assert.equal("update" in query, false);
  },
};

export async function checkCatalogueQuery(module) {
  for (const check of Object.values(cases)) await check(module);
}
