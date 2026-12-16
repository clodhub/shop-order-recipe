import {load,manifest} from "./runtime.mjs";
import {checkState} from "./state-check.mjs";
let pool;
if(manifest.identity.name.endsWith("/postgres-state")) {
 if(!process.env.CLOD_POSTGRES_MODULE || !process.env.CLOD_POSTGRES_URL) throw new Error("Real PostgreSQL test configuration is required");
 const {default:pg}=await import(process.env.CLOD_POSTGRES_MODULE);
 pool=new pg.Pool({connectionString:process.env.CLOD_POSTGRES_URL});
}
try {await checkState(await load("server/index.mjs"),pool);}
finally {await pool?.end();}
console.log("Transactional state: durable repetition, isolation, snapshots and restart checks passed");
