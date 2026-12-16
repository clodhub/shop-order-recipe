export function createWorkflow(store, namespace, context) {
  const error = (code, message = code) => Object.assign(new Error(message), { code });
  return async function run(requestKey, payload, action) {
    if (typeof requestKey !== "string" || !/^[a-zA-Z0-9-]{1,100}$/u.test(requestKey)) throw error("invalid_input", "A request identifier is required");
    const id = JSON.stringify([context.actorId, requestKey]);
    const begun = await store.change(context, namespace, "begin", requestKey, payload, current => {
      const state = current ?? { commands: [] };
      const command = { id, startedAt: new Date().toISOString(), status: "pending", result: null, steps: [] };
      state.commands.push(command);
      return { state, result: command };
    });
    const saved = (await store.read(context, namespace)).commands.find(item => item.id === id);
    if (saved.status === "complete") return saved.result;
    if (saved.status === "failed") throw error(saved.result.code, saved.result.message);
    const step = async (name, prepare) => {
      if (!/^[a-z-]{1,30}$/u.test(name)) throw error("invalid_input");
      const command = (await store.read(context, namespace)).commands.find(item => item.id === id);
      const previous = command.steps.find(item => item.name === name);
      let outcome = previous?.outcome;
      if (!outcome) {
        try { outcome = { ok: true, result: await prepare() }; }
        catch (failure) {
          if (!["invalid_input", "not_found", "conflict", "forbidden", "unauthorised"].includes(failure.code)) throw failure;
          outcome = { ok: false, result: { code: failure.code, message: failure.message } };
        }
        outcome = await store.change(context, namespace, "prepare", JSON.stringify([requestKey, name]), { id, name }, state => {
          state.commands.find(item => item.id === id).steps.push({ name, outcome });
          return { state, result: outcome };
        });
      }
      if (!outcome.ok) throw error(outcome.result.code, outcome.result.message);
      return outcome.result;
    };
    try {
      const result = await action({ ...begun, step });
      const completed = await store.change(context, namespace, "complete", requestKey, { id }, state => {
        const command = state.commands.find(item => item.id === id);
        if (command.status === "pending") { command.status = "complete"; command.result = result; }
        return { state, result: { status: command.status, result: command.result } };
      });
      if (completed.status === "failed") throw error(completed.result.code, completed.result.message);
      return completed.result;
    } catch (failure) {
      if (["invalid_input", "not_found", "conflict", "forbidden", "unauthorised"].includes(failure.code)) {
        const result = { code: failure.code, message: failure.message };
        const recorded = await store.change(context, namespace, "fail", requestKey, { id }, state => {
          const command = state.commands.find(item => item.id === id);
          if (command.status === "pending") { command.status = "failed"; command.result = result; }
          return { state, result: { status: command.status, result: command.result } };
        });
        if (recorded.status === "complete") return recorded.result;
        throw error(recorded.result.code, recorded.result.message);
      }
      throw failure;
    }
  };
}
