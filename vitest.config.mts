import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'threads',
    include: configDefaults.include.map(pattern => 'server/' + pattern),
    // Shells expand unquoted CLI globs before Vitest gets them.
    exclude: [...configDefaults.exclude, 'server/dist/**'],
  },
})
