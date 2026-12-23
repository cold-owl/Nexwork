import { z } from 'zod';

/**
 * Configure Zod v4 in jitless mode before any schema objects are constructed.
 *
 * Without jitless mode, Zod's `allowsEval` probe runs `new Function("")` at
 * schema definition time, triggering CSP `securitypolicyviolation` errors
 * under strict policies without `'unsafe-eval'`.
 */
z.config({ jitless: true });
