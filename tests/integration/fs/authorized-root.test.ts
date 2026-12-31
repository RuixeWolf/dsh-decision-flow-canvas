import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createAuthorizedRoot,
  isAuthorizedRoot,
  SafeFileStore,
  type AuthorizedRoot,
} from '../../../src/index.js'
import { createTempFsRoot, wrapFileSystem } from '../../helpers/fs-fixtures.js'

function errorCode(result: {
  readonly ok: boolean
  readonly error?: { readonly code: string }
}): string | null {
  return result.ok ? null : (result.error?.code ?? null)
}

describe('AuthorizedRoot boundary', () => {
  it('opens only an existing trusted absolute directory and hides its location behind a handle', async () => {
    const temp = createTempFsRoot()
    try {
      const store = new SafeFileStore()
      const opened = await store.authorizeRoot(temp.path)
      expect(opened.ok).toBe(true)
      if (!opened.ok) return
      const root = opened.value
      expect(isAuthorizedRoot(root)).toBe(true)
      expect(root.handleKind).toBe('dfc-authorized-root')
      expect(root.rootId).toMatch(/^root-[0-9a-f]{32}$/)
      expect(JSON.stringify(root)).not.toContain(temp.path)
      expect(JSON.stringify(root)).not.toContain(temp.path.replaceAll('\\', '\\\\'))

      writeFileSync(join(temp.path, 'inside.txt'), 'hello')
      const scanned = await store.scanDirectory(root, '')
      expect(scanned.ok).toBe(false)
      const manifest = await store.scanDirectory(root, '.')
      expect(manifest.ok).toBe(false)
    } finally {
      temp.cleanup()
    }
  })

  it('rejects forged handles, bare root strings and absolute user paths without touching files', async () => {
    const temp = createTempFsRoot()
    try {
      const store = new SafeFileStore()
      const root = await store.authorizeRoot(temp.path)
      expect(root.ok).toBe(true)
      if (!root.ok) return
      const outside = join(temp.path, 'outside.txt')
      writeFileSync(outside, 'outside')

      const forged = {
        handleKind: 'dfc-authorized-root',
        rootId: root.value.rootId,
      } as AuthorizedRoot
      const forgedResult = await store.scanDirectory(forged, 'outside.txt')
      expect(errorCode(forgedResult)).toBe('PATH_UNSAFE')
      if (!forgedResult.ok) {
        expect((forgedResult.error.params as { readonly reason?: string }).reason).toBe(
          'forged_root'
        )
      }

      const rawStringResult = await store.scanDirectory(
        temp.path as unknown as AuthorizedRoot,
        'outside.txt'
      )
      expect(errorCode(rawStringResult)).toBe('PATH_UNSAFE')

      for (const badPath of [
        outside,
        '../outside.txt',
        'C:\\outside.txt',
        '\\\\server\\share\\x',
      ]) {
        const result = await store.scanDirectory(root.value, badPath)
        expect(errorCode(result)).toBe('PATH_UNSAFE')
        if (!result.ok) {
          expect((result.error.params as { readonly reason?: string }).reason).not.toContain(
            'outside'
          )
        }
      }
      expect((await store.scanDirectory(root.value, '../outside.txt')).ok).toBe(false)
    } finally {
      temp.cleanup()
    }
  })

  it('rejects missing roots, non-directories and non-absolute root strings', async () => {
    const temp = createTempFsRoot()
    try {
      const missing = join(temp.path, 'missing')
      const missingResult = await createAuthorizedRoot(missing)
      expect(errorCode(missingResult)).toBe('PATH_UNSAFE')
      if (!missingResult.ok) {
        expect((missingResult.error.params as { readonly reason?: string }).reason).toBe(
          'root_missing'
        )
      }

      const file = join(temp.path, 'file.txt')
      writeFileSync(file, 'x')
      const fileResult = await createAuthorizedRoot(file)
      expect(errorCode(fileResult)).toBe('PATH_UNSAFE')
      if (!fileResult.ok) {
        expect((fileResult.error.params as { readonly reason?: string }).reason).toBe(
          'root_not_directory'
        )
      }

      const relativeResult = await createAuthorizedRoot('relative/root')
      expect(errorCode(relativeResult)).toBe('PATH_UNSAFE')
      if (!relativeResult.ok) {
        expect((relativeResult.error.params as { readonly reason?: string }).reason).toBe(
          'root_not_absolute'
        )
      }

      const emptyResult = await createAuthorizedRoot('')
      expect(errorCode(emptyResult)).toBe('PATH_UNSAFE')
      const typeResult = await createAuthorizedRoot(42 as unknown as string)
      expect(errorCode(typeResult)).toBe('PATH_UNSAFE')
      const nulResult = await createAuthorizedRoot(`${temp.path}\u0000x`)
      expect(errorCode(nulResult)).toBe('PATH_UNSAFE')
      if (!nulResult.ok) {
        expect((nulResult.error.params as { readonly reason?: string }).reason).toBe(
          'control_character'
        )
      }
    } finally {
      temp.cleanup()
    }
  })

  it('rejects a symlink/junction root and a root whose immediate parent is a link', async () => {
    const temp = createTempFsRoot()
    try {
      const target = join(temp.path, 'real-root')
      mkdirSync(target)
      const link = join(temp.path, 'linked-root')
      symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
      const linkResult = await createAuthorizedRoot(link)
      expect(errorCode(linkResult)).toBe('FILE_LINK_UNSAFE')
      if (!linkResult.ok) {
        expect((linkResult.error.params as { readonly reason?: string }).reason).toBe(
          'symlink_or_reparse'
        )
      }

      const realParent = join(temp.path, 'real-parent')
      mkdirSync(join(realParent, 'child'), { recursive: true })
      const parentLink = join(temp.path, 'parent-link')
      symlinkSync(realParent, parentLink, process.platform === 'win32' ? 'junction' : 'dir')
      const childThroughLink = await createAuthorizedRoot(join(parentLink, 'child'))
      expect(errorCode(childThroughLink)).toBe('FILE_LINK_UNSAFE')
    } finally {
      temp.cleanup()
    }
  })

  it('fails closed when the root directory identity changes after authorization', async () => {
    const temp = createTempFsRoot()
    const moved = `${temp.path}-moved`
    try {
      const store = new SafeFileStore()
      const root = await store.authorizeRoot(temp.path)
      expect(root.ok).toBe(true)
      if (!root.ok) return
      renameSync(temp.path, moved)
      mkdirSync(temp.path)
      const after = await store.scanSelection(root.value, ['anything.txt'])
      expect(errorCode(after)).toBe('FILE_CHANGED')
      if (!after.ok) {
        expect((after.error.params as { readonly reason?: string }).reason).toBe('root_changed')
      }
    } finally {
      temp.cleanup()
      rmSync(moved, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('maps parent replacement and unreadable-root failures through the injected fs seam', async () => {
    const temp = createTempFsRoot()
    try {
      const parent = join(temp.path, 'parent')
      const child = join(parent, 'child')
      mkdirSync(child, { recursive: true })
      let flipParentIdentity = false
      const fs = wrapFileSystem({
        lstat: async (path) => {
          const stat = await lstat(path, { bigint: true })
          if (flipParentIdentity && path === parent) {
            return new Proxy(stat, {
              get(target, property) {
                if (property === 'ino') return target.ino + 999n
                const value = Reflect.get(target, property, target)
                return typeof value === 'function' ? value.bind(target) : value
              },
            })
          }
          return stat
        },
      })
      const store = new SafeFileStore({ fs })
      const root = await store.authorizeRoot(child)
      expect(root.ok).toBe(true)
      if (!root.ok) return
      flipParentIdentity = true
      const result = await store.scanSelection(root.value, ['x.txt'])
      expect(errorCode(result)).toBe('FILE_CHANGED')
      if (!result.ok) {
        expect((result.error.params as { readonly reason?: string }).reason).toBe('root_changed')
      }
    } finally {
      temp.cleanup()
    }
  })
})
