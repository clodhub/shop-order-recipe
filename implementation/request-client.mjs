function canonical(value) {
  if (value === null || typeof value !== "object") {
    const text = JSON.stringify(value);
    if (text === undefined || typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Invalid request value");
    return text;
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError("Invalid request object");
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}

export function createRequests({ headers, storage, storageKey, fetch: send = globalThis.fetch, randomUUID = () => crypto.randomUUID() }) {
  const load = () => {
    const value = JSON.parse(storage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(value) || value.length > 128 || value.some(row => !Array.isArray(row) || row.length !== 2
        || row.some(item => typeof item !== "string"))) throw new Error("Saved requests are invalid");
    return new Map(value);
  };
  const save = pending => {
    const text = JSON.stringify([...pending]);
    if (pending.size > 128 || text.length > 262144) throw new Error("Resolve pending requests before sending more changes");
    storage.setItem(storageKey, text);
  };
  const request = async function request(path, data) {
    const mutation = data !== undefined;
    let identity, requestId;
    if (mutation) {
      identity = canonical([path, data]);
      const pending = load();
      if ([...pending.keys()].some(key => key !== identity && JSON.parse(key)[0] === path)) {
        throw new Error("An earlier change has an unknown outcome. Retry unfinished changes before changing these values.");
      }
      requestId = pending.get(identity) ?? randomUUID();
      pending.set(identity, requestId);
      save(pending);
    }
    const complete = () => {
      const pending = load();
      if (pending.get(identity) === requestId) { pending.delete(identity); save(pending); }
    };
    const response = await send(path, { headers: headers(), ...(mutation ? {
      method: "POST", body: JSON.stringify({ ...data, requestId }),
    } : {}) });
    if (!response.ok) {
      if (mutation && response.status < 500 && ![408, 429].includes(response.status)) complete();
      let detail;
      try { detail = (await response.json()).error; } catch {}
      throw new Error(detail || "The operation failed");
    }
    if (mutation) {
      await response.clone().json();
      complete();
    }
    return response;
  };
  request.pending = () => [...load().keys()].map(key => {
    const [path, input] = JSON.parse(key);
    return { path, input };
  });
  return request;
}
