import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openRecords } from "./components/records/server/index.ts";
import { formatMoney, installedSettings } from "./components/money/server/index.ts";

const settings = JSON.parse(await readFile(new URL("./shop.json", import.meta.url), "utf8"));
const currency = installedSettings().currency;
const port = Number(process.env.PORT || 8080);
const token = process.env.SHOP_ADMIN_TOKEN || "";
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT must be between 1024 and 65535");
if (!["demo", "live"].includes(settings.mode)) throw new Error("Choose demo or live mode");
if (settings.mode === "live" && (token.length < 24 || /example|placeholder|lorem/i.test(settings.shopName))) {
  throw new Error("Live content needs a real shop name and SHOP_ADMIN_TOKEN of at least 24 characters");
}
const store = await openRecords({ directory: fileURLToPath(new URL("./data", import.meta.url)) });
const products = store.collection("products"), slots = store.collection("collection-slots");
const orders = store.collection("orders"), metadata = store.collection("metadata");
await orders.createIndexes([{ key: { requestId: 1 }, unique: true }]);
if (settings.mode === "demo" && !await metadata.findOne({ _id: "example-seeded" })) {
  if (!await products.countDocuments() && !await slots.countDocuments()) {
    for (const product of [
      { _id: randomUUID(), title: "Example bread", price: 450, example: true },
      { _id: randomUUID(), title: "Example preserve", price: 600, example: true },
    ]) await products.insertOne(product);
    await slots.insertOne({ _id: randomUUID(), title: "Example Saturday collection", capacity: 10, example: true });
  }
  await metadata.insertOne({ _id: "example-seeded" });
}
if (settings.mode === "live" && (await products.countDocuments({ example: true }) || await slots.countDocuments({ example: true }))) {
  throw new Error("Remove example products and collection slots before using live content");
}
const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
const origins = new Set([...hosts].map(host => `http://${host}`));
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (value, limit) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw failure("Invalid text");
  return value.trim();
};
const integer = (value, maximum) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw failure("Invalid quantity or amount");
  return value;
};
const authorized = request => {
  const expected = Buffer.from(token);
  const supplied = Buffer.from(request.headers.authorization?.replace(/^Bearer /, "") || "");
  return expected.length > 0 && expected.length === supplied.length && timingSafeEqual(expected, supplied);
};
async function body(request) {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw failure("Use a JSON request");
  let bytes = 0;
  const parts = [];
  for await (const part of request) {
    bytes += part.length;
    if (bytes > 32768) throw failure("Request too large", 413);
    parts.push(part);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw failure("Invalid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw failure("Expected an object");
  return value;
}
let writes = Promise.resolve();
async function change(path, value) {
  if (path === "/api/order") {
    const requestId = text(value.requestId, 80);
    if (!/^[a-f0-9-]{36}$/.test(requestId)) throw failure("Invalid request identifier");
    const previous = await orders.findOne({ requestId });
    if (previous) return { reference: previous._id, total: previous.formattedTotal };
    const customer = text(value.customer, 120), slotId = text(value.slotId, 80);
    const slot = await slots.findOne({ _id: slotId });
    if (!slot) throw failure("Choose a collection slot");
    if (await orders.countDocuments({ slotId, status: { $ne: "cancelled" } }) >= slot.capacity) throw failure("That collection slot is full", 409);
    if (!Array.isArray(value.lines) || !value.lines.length || value.lines.length > 30) throw failure("Choose between 1 and 30 products");
    const seen = new Set(), lines = [];
    let total = 0;
    for (const line of value.lines) {
      if (!line || typeof line !== "object" || seen.has(line.productId)) throw failure("Invalid or repeated product");
      const product = await products.findOne({ _id: text(line.productId, 80) });
      if (!product) throw failure("A product is no longer available");
      seen.add(line.productId);
      const quantity = integer(line.quantity, 99);
      total += product.price * quantity;
      if (!Number.isSafeInteger(total)) throw failure("Order total is too large");
      lines.push({ title: product.title, price: product.price, quantity });
    }
    const reference = randomUUID(), formattedTotal = formatMoney(total, currency, "en");
    await orders.insertOne({ _id: reference, requestId, customer, slotId, collection: slot.title,
      lines, total, formattedTotal, currency, status: "new", at: new Date().toISOString() });
    return { reference, total: formattedTotal };
  }
  if (path === "/api/admin/product") {
    return products.insertOne({ _id: randomUUID(), title: text(value.title, 120), price: integer(value.price, 100000000), example: false });
  }
  if (path === "/api/admin/slot") {
    return slots.insertOne({ _id: randomUUID(), title: text(value.title, 160), capacity: integer(value.capacity, 10000), example: false });
  }
  if (path === "/api/admin/status") {
    if (!["new", "ready", "collected", "cancelled"].includes(value.status)) throw failure("Invalid order status");
    return orders.updateOne({ _id: text(value.id, 80) }, { $set: { status: value.status } });
  }
  if (path === "/api/admin/remove-examples") {
    await products.deleteMany({ example: true });
    await slots.deleteMany({ example: true });
    return { removed: true };
  }
  throw failure("Not found", 404);
}
const server = createServer(async (request, response) => {
  response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Cache-Control", "no-store");
  try {
    if (!hosts.has(request.headers.host)) throw failure("Unrecognized host", 403);
    const path = new URL(request.url, `http://${request.headers.host}`).pathname;
    if (path.startsWith("/api/")) {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      if (request.method === "GET" && path === "/api/catalogue") {
        const catalogue = await products.find();
        const available = await slots.find();
        response.end(JSON.stringify({ shopName: settings.shopName, mode: settings.mode, currency,
          products: catalogue.map(row => ({ ...row, formattedPrice: formatMoney(row.price, currency, "en") })),
          slots: await Promise.all(available.map(async row => ({ ...row,
            remaining: Math.max(0, row.capacity - await orders.countDocuments({ slotId: row._id, status: { $ne: "cancelled" } })) }))) }));
        return;
      }
      if (path.startsWith("/api/admin/") && !authorized(request) && !(settings.mode === "demo" && !token)) {
        throw failure("Shop access token required", 401);
      }
      if (request.method === "GET" && path === "/api/admin/orders") {
        response.end(JSON.stringify(await orders.find({}, { sort: { at: -1 }, limit: 500 })));
        return;
      }
      if (request.method === "GET" && path === "/api/admin/export") {
        response.setHeader("Content-Type", "application/x-ndjson");
        response.setHeader("Content-Disposition", 'attachment; filename="shop-records.ndjson"');
        response.end(await store.exportAll());
        return;
      }
      if (request.method !== "POST" || !origins.has(request.headers.origin)) throw failure("Request origin or method refused", 403);
      const value = await body(request);
      const operation = writes.then(() => change(path, value));
      writes = operation.catch(() => undefined);
      response.end(JSON.stringify(await operation));
      return;
    }
    const files = { "/": ["index.html", "text/html"], "/shop.js": ["shop.js", "text/javascript"] };
    if (request.method !== "GET" || !files[path]) throw failure("Not found", 404);
    response.setHeader("Content-Type", files[path][1] + "; charset=utf-8");
    response.end(await readFile(new URL("./" + files[path][0], import.meta.url)));
  } catch (error) {
    response.statusCode = error.status || 500;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: error.status ? error.message : "The operation could not be completed" }));
  }
});
server.listen(port, "127.0.0.1", () => console.log(`Shop ordering evaluation: http://localhost:${port}`));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  server.close(async () => { await writes; await store.close(); process.exit(0); });
});
