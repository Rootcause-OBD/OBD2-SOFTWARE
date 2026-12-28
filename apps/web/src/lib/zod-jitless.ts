// Zod compiles validators with `new Function`, which the Content-Security-Policy
// refuses. It would fall back by itself, but only after a blocked probe that
// reports a violation on every page. Import this before any schema module: zod
// decides when a schema is created.
import { z } from "zod";

z.config({ jitless: true });
