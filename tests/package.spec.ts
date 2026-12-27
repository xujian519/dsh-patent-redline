import { describe, expect, it } from 'vitest'
import pkg from '../package.json'
import { PACKAGE_NAME } from '../tsdown.config'

describe('package manifest contract', () => {
  it('registers the client module under the package name the shell resolves', () => {
    expect(PACKAGE_NAME).toBe(pkg.name)
    expect(pkg.name).toBe('dsh-redline-plugin')
    expect(pkg.dsh.client.platform).toBe('web')
  })
})
