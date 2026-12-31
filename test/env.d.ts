import type { D1Migration } from '@cloudflare/vitest-plugin'
import type { Env as AppEnv } from '../worker/core.ts'

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {
      TEST_MIGRATIONS: D1Migration[]
    }
  }
}
