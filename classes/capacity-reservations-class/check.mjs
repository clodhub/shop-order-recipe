import {load} from "./runtime.mjs";
import {checkDomain} from "./checks.mjs";
await checkDomain("capacity-reservations",await load("server/index.mjs"));
console.log("capacity-reservations: shared behaviour passed");
