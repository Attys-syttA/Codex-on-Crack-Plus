import { config } from 'zod/v4/core';

// Zod reads this setting when constructing schemas, before the app starts.
config({ jitless: true });
