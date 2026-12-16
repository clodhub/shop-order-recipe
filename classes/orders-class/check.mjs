import {load} from "./runtime.mjs";
import {checkDomain} from "./checks.mjs";
await checkDomain("orders",await load("server/index.mjs"));
console.log("orders: shared behaviour passed");
