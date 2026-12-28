/**
 * zod, set up once for this app. zod 4 builds validators at run time with `new Function` where it can; the Content Security Policy
 * forbids that and reports even the attempt, so it is switched off (it costs a little speed on inputs this small). Import `z` from here.
 */
import { z } from 'zod';

z.config({ jitless: true });

export { z };
