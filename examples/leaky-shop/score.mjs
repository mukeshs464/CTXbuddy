/** `npm run build` in the main folder first, then `node examples/leaky-shop/score.mjs`. */
import { score } from "../score.mjs";
import { FIXES, HOLES } from "./fixes.mjs";
import { makeRepo } from "./make-repo.mjs";

await score({ makeRepo, holes: HOLES, fixes: FIXES, workers: 6, port: 3400 });
