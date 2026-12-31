import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(
  fileURLToPath(new URL('../../src/client/styles/panel.css', import.meta.url)),
  'utf8'
)

describe('panel stylesheet host theme tokens', () => {
  it('styles the primary button with tokens defined by the rc.2 theme', () => {
    const primary = /\.dfc-button-primary\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(primary).toContain('--dsw-alias-state-business-primary')
    expect(primary).toContain('--dsw-alias-label-on-color')
    // The rc.2 theme has no `--dsw-alias-label-inverse`; the fallback made the
    // primary action white-on-white in the dark Desktop theme.
    expect(css).not.toContain('--dsw-alias-label-inverse')
  })
})
