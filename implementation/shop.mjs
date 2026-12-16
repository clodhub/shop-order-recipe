import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createTransactionalState } from "./components/state/server/index.mjs";
import { createCapacityReservations } from "./components/capacity/server/index.mjs";
import { createOrders } from "./components/orders/server/index.mjs";
import { createCatalogueQuery } from "./components/catalogue/server/index.mjs";
import { formatMoney, installedSettings } from "./components/money/server/index.ts";
import { createShopWorkflow } from "./shop-workflow.mjs";

const settings = JSON.parse(await readFile(new URL("./shop.json", import.meta.url), "utf8"));
const currency = installedSettings().currency;
const port = Number(process.env.PORT || 8080);
const token = process.env.SHOP_ADMIN_TOKEN || "";
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT must be between 1024 and 65535");
if (!["demo", "live"].includes(settings.mode)) throw new Error("Choose demo or live mode");
if (settings.mode === "live" && (token.length < 24 || /example|placeholder|lorem/i.test(settings.shopName))) {
  throw new Error("Live content needs a real shop name and SHOP_ADMIN_TOKEN of at least 24 characters");
}
const directory = fileURLToPath(new URL("./data", import.meta.url));
await mkdir(directory, { recursive: true });
const store = await createTransactionalState({ path: directory + "/shop.sqlite" });
const context = { organisationId: "local-shop", actorId: "shop-server", permissions: ["*"] };
const capacity = createCapacityReservations({ store });
const orders = createOrders({ store });
const workflow = createShopWorkflow({ store, context, orders, capacity, currency, formatMoney, createCatalogueQuery });
if (settings.mode === "demo") {
  await workflow.change("/api/admin/product", { requestId: "example-bread", title: "Example bread", price: 450, example: true });
  await workflow.change("/api/admin/product", { requestId: "example-preserve", title: "Example preserve", price: 600, example: true });
  await workflow.change("/api/admin/slot", { requestId: "example-collection", title: "Example Saturday collection", capacity: 10, example: true });
}
const initial = await workflow.catalogue();
if (settings.mode === "live" && (initial.products.some(row => row.example) || initial.slots.some(row => row.example))) {
  throw new Error("Remove example products and collection slots before using live content");
}
const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
const origins = new Set([...hosts].map(host => `http://${host}`));
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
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
        response.end(JSON.stringify({ shopName: settings.shopName, mode: settings.mode, ...await workflow.catalogue() }));
        return;
      }
      if (path.startsWith("/api/admin/") && !authorized(request) && !(settings.mode === "demo" && !token)) {
        throw failure("Shop access token required", 401);
      }
      if (request.method === "GET" && path === "/api/admin/orders") {
        response.end(JSON.stringify(await workflow.listOrders()));
        return;
      }
      if (request.method === "GET" && path === "/api/admin/export") {
        await writes;
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Content-Disposition", 'attachment; filename="shop-records.json"');
        response.end(JSON.stringify(await workflow.exportAll()));
        return;
      }
      if (request.method !== "POST" || !origins.has(request.headers.origin)) throw failure("Request origin or method refused", 403);
      const value = await body(request);
      const operation = writes.then(() => workflow.change(path, value));
      writes = operation.catch(() => undefined);
      response.end(JSON.stringify(await operation));
      return;
    }
    const files = { "/": ["index.html", "text/html"], "/shop.js": ["shop.js", "text/javascript"],
      "/request-client.mjs": ["request-client.mjs", "text/javascript"] };
    if (request.method !== "GET" || !files[path]) throw failure("Not found", 404);
    response.setHeader("Content-Type", files[path][1] + "; charset=utf-8");
    response.end(await readFile(new URL("./" + files[path][0], import.meta.url)));
  } catch (error) {
    response.statusCode = error.status || ({ invalid_input: 400, unauthorised: 401, forbidden: 403, not_found: 404, conflict: 409, unavailable: 503, unknown_outcome: 503 }[error.code]) || 500;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: error.status || error.code ? error.message : "The operation could not be completed" }));
  }
});
server.listen(port, "127.0.0.1", () => console.log(`Shop ordering evaluation: http://localhost:${port}`));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  server.close(async () => { await writes; await store.close(); process.exit(0); });
});
