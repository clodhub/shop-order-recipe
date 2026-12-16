import { load } from "./runtime.mjs";
import { checkCatalogueQuery } from "./checks.mjs";

await checkCatalogueQuery(await load("server/index.mjs"));
console.log("Catalogue queries: scoped reads, offer types, pagination and failures passed");
