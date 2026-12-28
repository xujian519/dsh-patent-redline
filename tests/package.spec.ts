import { describe, expect, it } from 'vitest'
import pkg from '../package.json'
import { PACKAGE_NAME } from '../tsdown.config'

describe('package manifest contract', () => {
  it('registers the client module under the package name the shell resolves', () => {
    expect(PACKAGE_NAME).toBe(pkg.name)
    expect(pkg.name).toBe('dsh-patent-redline')
    expect(pkg.dsh.client.platform).toBe('web')
  })

  it('points package links at the public repository', () => {
    expect(pkg.repository.url).toBe('https://github.com/xujian519/dsh-patent-redline.git')
    expect(pkg.homepage).toBe('https://github.com/xujian519/dsh-patent-redline#readme')
    expect(pkg.bugs.url).toBe('https://github.com/xujian519/dsh-patent-redline/issues')
  })

  it('ships built host, client and native helper outputs in the package', () => {
    expect(pkg.files).toContain('lib')
    expect(pkg.files).toContain('native/macos/build/RedlineHelper')
  })
})
