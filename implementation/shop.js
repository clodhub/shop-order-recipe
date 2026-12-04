const element = id => document.getElementById(id);
let catalogue;
let requestId = crypto.randomUUID();
const quantities = new Map();
async function request(path, data) {
  const response = await fetch(path, { headers: { "content-type": "application/json", authorization: `Bearer ${element("token").value}` },
    ...(data ? { method: "POST", body: JSON.stringify(data) } : {}) });
  if (!response.ok) throw new Error((await response.json()).error || "The operation failed");
  return response;
}
async function refresh() {
  catalogue = await (await request("/api/catalogue")).json();
  element("shop-name").textContent = catalogue.shopName;
  document.title = catalogue.shopName;
  element("products").replaceChildren();
  quantities.clear();
  for (const product of catalogue.products) {
    const card = document.createElement("div"), heading = document.createElement("h3");
    const price = document.createElement("p"), label = document.createElement("label"), quantity = document.createElement("input");
    card.className = "product";
    heading.textContent = product.title + (product.example ? " (Example)" : "");
    price.textContent = product.formattedPrice;
    label.textContent = "Quantity ";
    quantity.type = "number"; quantity.min = "0"; quantity.max = "99"; quantity.value = "0";
    label.append(quantity); card.append(heading, price, label); element("products").append(card);
    quantities.set(product._id, quantity);
  }
  element("slot-choice").replaceChildren();
  for (const slot of catalogue.slots) {
    const option = document.createElement("option");
    option.value = slot._id; option.disabled = slot.remaining === 0;
    option.textContent = `${slot.title} (${slot.remaining} spaces)${slot.example ? " - Example" : ""}`;
    element("slot-choice").append(option);
  }
}
async function perform(action) {
  element("message").textContent = "";
  element("message").className = "";
  try { await action(); } catch (error) { element("message").className = "error"; element("message").textContent = error.message; }
}
element("order-form").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector("button");
  button.disabled = true;
  perform(async () => {
    const values = Object.fromEntries(new FormData(form));
    values.lines = [...quantities].filter(([, input]) => Number(input.value) > 0)
      .map(([productId, input]) => ({ productId, quantity: Number(input.value) }));
    values.requestId = requestId;
    const receipt = await (await request("/api/order", values)).json();
    requestId = crypto.randomUUID();
    form.reset();
    await refresh();
    element("message").textContent = `Order ${receipt.reference} received. Total ${receipt.total}, payable on collection.`;
  }).finally(() => { button.disabled = false; });
});
async function loadOrders() {
  const orders = await (await request("/api/admin/orders")).json();
  element("orders").replaceChildren();
  for (const order of orders) {
    const row = document.createElement("li"), heading = document.createElement("strong"), details = document.createElement("p");
    heading.textContent = `${order.customer} - ${order.formattedTotal} - ${order.status}`;
    details.textContent = `${order.collection}: ${order.lines.map(line => `${line.quantity} x ${line.title}`).join(", ")}`;
    row.append(heading, details);
    for (const status of ["ready", "collected", "cancelled"]) {
      const button = document.createElement("button"); button.textContent = "Mark " + status;
      button.addEventListener("click", () => perform(async () => {
        await request("/api/admin/status", { id: order._id, status }); await loadOrders(); await refresh();
      }));
      row.append(button);
    }
    element("orders").append(row);
  }
}
element("load-orders").addEventListener("click", () => perform(loadOrders));
for (const [id, route] of [["product-form", "/api/admin/product"], ["slot-form", "/api/admin/slot"]]) {
  element(id).addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    perform(async () => {
      const values = Object.fromEntries(new FormData(form));
      for (const name of ["price", "capacity"]) if (name in values) values[name] = Number(values[name]);
      await request(route, values); form.reset(); await refresh();
    });
  });
}
element("remove-examples").addEventListener("click", () => {
  if (confirm("Remove the marked example products and collection slots?")) perform(async () => {
    await request("/api/admin/remove-examples", {}); await refresh();
  });
});
element("export").addEventListener("click", () => perform(async () => {
  const blob = await (await request("/api/admin/export")).blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob); link.download = "shop-records.ndjson"; link.click(); URL.revokeObjectURL(link.href);
}));
perform(refresh);
