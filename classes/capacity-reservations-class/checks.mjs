import assert from "node:assert/strict";

export function memoryState() {
  const documents = new Map(), requests = new Map();
  const key = (context, namespace) => JSON.stringify([context.organisationId, namespace]);
  return {
    async read(context, namespace) { return structuredClone(documents.get(key(context, namespace)) ?? null); },
    async change(context, namespace, operation, requestKey, payload, update) {
      const location = key(context, namespace);
      const identity = JSON.stringify([location, context.actorId, operation, requestKey]);
      if (requests.has(identity)) {
        const previous = requests.get(identity);
        assert.deepEqual(payload, previous.payload, "request payload changed");
        return structuredClone(previous.result);
      }
      const outcome = update(structuredClone(documents.get(location) ?? null));
      documents.set(location, structuredClone(outcome.state));
      requests.set(identity, { payload: structuredClone(payload), result: structuredClone(outcome.result) });
      return structuredClone(outcome.result);
    },
    async exportNamespace(context, namespace) {
      return { state: await this.read(context, namespace), requests: [] };
    },
    async importNamespace(context, namespace, document) {
      if (documents.has(key(context, namespace))) throw Object.assign(new Error("not empty"), { code: "conflict" });
      documents.set(key(context, namespace), structuredClone(document.state));
      return { imported: true };
    },
  };
}

export async function checkDomain(name, candidate) {
  const context = { organisationId: "example", actorId: "owner", permissions: ["*"] };
  const store = memoryState();
  const now = () => "2030-01-01T10:00:00.000Z";
  const at = now(), later = "2030-01-01T11:00:00.000Z";
  if (name === "capacity-reservations") {
    const api = candidate.createCapacityReservations({ store, now });
    await api.defineResource(context, "resource", { id: "room", kind: "occurrence", capacity: 1 });
    const input = { resourceId: "room", window: { kind: "occurrence", occurrenceId: "event" },
      quantity: 1, expiresAt: later, reference: "example" };
    const allocation = await api.hold(context, "first", input);
    assert.equal((await api.confirm(context, "confirm", allocation.id)).status, "confirmed");
    await assert.rejects(api.hold(context, "second", input), error => error.code === "conflict");
    await api.release(context, "release", allocation.id);
    assert.equal((await api.availability(context, "room", input.window)).available, 1);
    await assert.rejects(api.getResource({ ...context, permissions: [] }, "room"), error => error.code === "forbidden");
    await assert.rejects(api.getResource({ ...context, organisationId: "other" }, "room"), error => error.code === "not_found");
  } else if (name === "memberships") {
    const api = candidate.createMemberships({ store, now });
    const input = { subjectId: "person", planId: "club", startsAt: at, endsAt: later };
    const row = await api.enrol(context, "enrol", input);
    assert.equal(await api.statusAt(context, row.id, at), "active");
    assert.equal(await api.statusAt(context, row.id, later), "expired");
    await assert.rejects(api.enrol(context, "duplicate", input), error => error.code === "conflict");
    await api.suspend(context, "suspend", row.id);
    assert.equal(await api.statusAt(context, row.id, at), "suspended");
    await api.end(context, "end", row.id);
    assert.equal(await api.statusAt(context, row.id, at), "ended");
  } else if (name === "event-schedules") {
    const api = candidate.createEventSchedules({ store });
    const row = await api.create(context, "create", { title: "Example", venueId: "hall", startsAt: at, endsAt: later, timeZone: "Europe/London" });
    assert.equal(row.status, "scheduled");
    await assert.rejects(api.cancel(context, "stale", { id: row.id, revision: 2 }), error => error.code === "conflict");
    assert.equal((await api.cancel(context, "cancel", { id: row.id, revision: 1 })).status, "cancelled");
  } else if (name === "event-registration") {
    const allocation = { id: "allocation", status: "confirmed", quantity: 1, window: { kind: "occurrence", occurrenceId: "event" },
      reference: "subject" };
    const api = candidate.createEventRegistration({ store, capacity: { async get() { return allocation; } } });
    const row = await api.register(context, "register", { eventId: "event", subjectId: "subject", allocationId: allocation.id });
    assert.equal(row.status, "active");
    await assert.rejects(api.register(context, "again", { eventId: "event", subjectId: "subject", allocationId: allocation.id }),
      error => error.code === "conflict");
    assert.equal((await api.cancel(context, "cancel", row.id)).status, "cancelled");
  } else if (name === "attendance") {
    const api = candidate.createAttendance({ store, now, registrations: { async get() { return { id: "registration", status: "active" }; } } });
    const row = await api.checkIn(context, "check", "registration");
    assert.equal(row.attended, true);
    assert.deepEqual(await api.checkIn(context, "check-again", "registration"), row);
    const corrected = await api.correct(context, "correct", { id: row.id, attended: false, reason: "Correction" });
    assert.equal(corrected.attended, false);
    assert.equal(corrected.history.length, 2);
  } else if (name === "orders") {
    const api = candidate.createOrders({ store, now });
    const input = { customerId: "person", reference: "collection",
      lines: [{ itemId: "bread", title: "Example bread", quantity: 2, unitPrice: { amountMinor: 450, currency: "EUR" } }] };
    const row = await api.create(context, "create", input);
    assert.deepEqual(row.total, { amountMinor: 900, currency: "EUR" });
    assert.deepEqual(await api.create(context, "create", input), row);
    await assert.rejects(api.transition(context, "skip", { id: row.id, revision: 1, status: "fulfilled" }), error => error.code === "conflict");
    assert.equal((await api.transition(context, "ready", { id: row.id, revision: 1, status: "ready" })).revision, 2);
  } else throw new Error("Unknown class check: " + name);
}
