import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function checkState(candidate, pool) {
  const root = await mkdtemp(join(tmpdir(), "clod-state-check-"));
  const options = { path: join(root, "state.sqlite"), pool };
  const context = { organisationId: "shared-class-check", actorId: "owner", permissions: ["*"] };
  const store = await candidate.createTransactionalState(options);
  const namespace = "check-" + crypto.randomUUID();
  try {
    const update = state => ({ state: { count: (state?.count ?? 0) + 1 }, result: 1 });
    assert.equal(await store.change(context, namespace, "increment", "one", { amount: 1 }, update), 1);
    assert.equal(await store.change(context, namespace, "increment", "one", { amount: 1 }, update), 1);
    await assert.rejects(store.change(context, namespace, "increment", "one", { amount: 2 }, update),
      error => error.code === "conflict");
    const state = await store.read(context, namespace);
    assert.deepEqual(state, { count: 1 });
    state.count = 99;
    assert.deepEqual(await store.read(context, namespace), { count: 1 });
    assert.equal(await store.read({ ...context, organisationId: "other" }, namespace), null);
    await assert.rejects(store.change(context, namespace, "broken", "two", {}, async () => ({ state: {}, result: null })),
      error => error.code === "invalid_input");
    await assert.rejects(store.change(context, namespace, "broken", "two", {}, update), error => error.code === "invalid_input");
    assert.deepEqual(await store.read(context, namespace), { count: 1 });
    const exported = await store.exportNamespace(context, namespace);
    assert.equal(exported.requests.length, 2);
    assert.equal(exported.requests[1].error.code, "invalid_input");
    await assert.rejects(store.read({ ...context, permissions: [] }, namespace), error => error.code === "forbidden");
    await assert.rejects(store.change({ ...context, permissions: [] }, namespace, "increment", "denied", {}, update),
      error => error.code === "forbidden");
    await assert.rejects(store.exportNamespace({ ...context, permissions: [] }, namespace), error => error.code === "forbidden");
    await store.close();
    const reopened = await candidate.createTransactionalState(options);
    try { assert.deepEqual(await reopened.read(context, namespace), { count: 1 }); }
    finally { await reopened.close(); }
  } finally { await store.close(); await rm(root, { recursive: true, force: true }); }
}
