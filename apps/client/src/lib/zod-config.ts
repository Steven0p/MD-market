import { z } from 'zod';

// Imported first by main.tsx. Zod 4 probes `new Function` to speed up parsing; under the
// Content-Security-Policy of docker/nginx (no 'unsafe-eval') the probe is reported as a violation
// even though Zod catches it. jitless skips the probe; the validation itself is identical.
z.config({ jitless: true });
