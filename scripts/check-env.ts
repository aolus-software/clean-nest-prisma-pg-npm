import "dotenv/config";

import { getEnv } from "@config";

/* Validates the environment with the same envalid schema the app uses at boot
   (libs/config/src/env/index.ts), without starting the app. On a missing or
   invalid variable envalid prints every problem and exits non-zero, so a deploy
   or CI run stops before it migrates or builds. Values are never printed. */
const env = getEnv();
process.stdout.write(`Environment is valid (NODE_ENV=${env.NODE_ENV}).\n`);
