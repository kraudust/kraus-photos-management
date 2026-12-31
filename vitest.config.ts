import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: { compatibilityFlags: ['nodejs_compat'], bindings: { LOCAL_USER: 'Tester', TEST_MIGRATIONS: await readD1Migrations('migrations') } },
    })),
  ],
  test: { include: ['test/**/*.test.ts'] },
})
