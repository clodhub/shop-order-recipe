import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the recipe has records and money slots without a payment service", async () => {
  const recipe = JSON.parse(await readFile(new URL("../recipe.json", import.meta.url), "utf8"));
  assert.deepEqual(recipe.components.map(slot => slot.id), ["records", "money"]);
  assert.equal(recipe.tests.defaultAnswers.mode, "demo");
});
