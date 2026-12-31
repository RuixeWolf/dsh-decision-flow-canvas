/**
 * W5.6 local-file probe (CAP-13): safe metadata/text preview of validated
 * probe-owned artifacts and export into a directory chosen through the
 * official Desktop directory picker. No product code or user files are used.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { errorText, labDir, svc, writeLab } from './util.ts'

const MAX_PREVIEW_BYTES = 128 * 1024
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.json', '.log', '.csv'])

interface ArtifactMeta {
  ok: true
  relPath: string
  size: number
  sha256: string
  nlink: number
  extension: string
}
interface PathRejected {
  ok: false
  reason: string
}

function inside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Validate a closed relative artifact path under a server-bound root. */
function validateArtifactPath(
  root: string,
  relPath: unknown
): { ok: true; target: string } | PathRejected {
  if (typeof relPath !== 'string' || relPath.length === 0 || relPath.length > 2000)
    return { ok: false, reason: 'path must be a non-empty bounded string' }
  if (relPath.includes('\0') || relPath.includes(':'))
    return { ok: false, reason: 'NUL/colon/ADS/drive syntax rejected' }
  if (isAbsolute(relPath) || relPath.startsWith('\\\\') || relPath.startsWith('//'))
    return { ok: false, reason: 'absolute or UNC path rejected' }
  const segments = relPath.split(/[\\/]/)
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..')
      return { ok: false, reason: 'empty/dot/traversal segment rejected' }
    if (/[. ]$/.test(segment)) return { ok: false, reason: 'trailing dot/space rejected' }
    if (RESERVED_NAME.test(segment)) return { ok: false, reason: 'reserved device name rejected' }
    if (/[<>"|?*]/.test(segment))
      return { ok: false, reason: 'illegal filename character rejected' }
  }
  const rootAbs = resolve(root)
  const target = resolve(rootAbs, ...segments)
  if (!inside(rootAbs, target))
    return { ok: false, reason: 'resolved path escapes authorized root' }
  let current = rootAbs
  try {
    if (!lstatSync(current).isDirectory() || lstatSync(current).isSymbolicLink())
      return { ok: false, reason: 'artifact root is not a plain directory' }
    for (const segment of segments.slice(0, -1)) {
      current = join(current, segment)
      const stat = lstatSync(current)
      if (stat.isSymbolicLink() || !stat.isDirectory())
        return { ok: false, reason: `ancestor is link or not directory: ${segment}` }
    }
    const leaf = lstatSync(target)
    if (leaf.isSymbolicLink()) return { ok: false, reason: 'target is a symbolic link or junction' }
    if (!leaf.isFile()) return { ok: false, reason: 'target is not a regular file' }
    if (leaf.nlink !== 1)
      return { ok: false, reason: `target is a hard link (nlink=${leaf.nlink})` }
    const rootReal = realpathSync(rootAbs).toLowerCase()
    const targetReal = realpathSync(target).toLowerCase()
    if (!targetReal.startsWith(`${rootReal}${sep}`))
      return { ok: false, reason: 'real path escapes authorized root' }
    return { ok: true, target }
  } catch (error) {
    return { ok: false, reason: `path check failed: ${errorText(error)}` }
  }
}

function inspectArtifact(root: string, relPath: unknown): ArtifactMeta | PathRejected {
  const validated = validateArtifactPath(root, relPath)
  if (!validated.ok) return validated
  try {
    const stat = statSync(validated.target)
    const sha256 = createHash('sha256').update(readFileSync(validated.target)).digest('hex')
    return {
      ok: true,
      relPath: String(relPath),
      size: stat.size,
      sha256,
      nlink: stat.nlink,
      extension: extname(String(relPath)).toLowerCase(),
    }
  } catch (error) {
    return { ok: false, reason: `metadata read failed: ${errorText(error)}` }
  }
}

function previewArtifact(
  root: string,
  relPath: unknown,
  precomputed?: ArtifactMeta
): Record<string, unknown> {
  const inspected = precomputed ?? inspectArtifact(root, relPath)
  if (!inspected.ok)
    return { ok: false, errorCode: 'path-or-metadata-rejected', reason: inspected.reason }
  const metadata = {
    relPath: inspected.relPath,
    size: inspected.size,
    sha256: inspected.sha256,
    nlink: inspected.nlink,
    extension: inspected.extension,
  }
  if (!TEXT_EXTENSIONS.has(inspected.extension)) {
    return {
      ok: true,
      kind: 'metadata-only',
      reason: 'unsupported-format',
      metadata,
      contentShown: false,
    }
  }
  let bytes: Buffer
  try {
    bytes = readFileSync(
      validateArtifactPath(root, relPath).ok ? resolve(root, String(relPath)) : ''
    )
  } catch (error) {
    // Locked or unreadable but stat-validated artifacts degrade to safe metadata.
    return {
      ok: true,
      kind: 'metadata-only',
      reason: 'read-failed-locked-or-unreadable',
      metadata,
      contentShown: false,
      readError: errorText(error).slice(0, 200),
    }
  }
  if (bytes.includes(0))
    return {
      ok: true,
      kind: 'metadata-only',
      reason: 'binary-content',
      metadata,
      contentShown: false,
    }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return {
      ok: true,
      kind: 'metadata-only',
      reason: 'invalid-utf8',
      metadata,
      contentShown: false,
    }
  }
  const truncated = bytes.length > MAX_PREVIEW_BYTES
  const previewText = truncated ? text.slice(0, MAX_PREVIEW_BYTES) : text
  const out: Record<string, unknown> = {
    ok: true,
    kind: inspected.extension === '.json' ? 'text-json' : 'text',
    metadata,
    contentShown: true,
    truncated,
    previewText,
  }
  if (inspected.extension === '.json') {
    try {
      JSON.parse(text)
      out.jsonValid = true
    } catch {
      out.jsonValid = false
    }
  }
  return out
}

/** Export basename validation: one path segment only, no ADS/traversal/reserved names. */
function validateExportName(name: unknown): { ok: true; name: string } | PathRejected {
  if (typeof name !== 'string' || name.length === 0 || name.length > 180)
    return { ok: false, reason: 'export name must be a non-empty bounded string' }
  if (name.includes('\0') || name.includes(':') || /[\\/]/.test(name))
    return { ok: false, reason: 'export name must be one path segment without colon/slash' }
  if (name === '.' || name === '..' || /[. ]$/.test(name))
    return { ok: false, reason: 'dot/trailing dot or space rejected' }
  if (RESERVED_NAME.test(name) || /[<>"|?*]/.test(name))
    return { ok: false, reason: 'reserved name or illegal character rejected' }
  return { ok: true, name }
}

function validateDestinationDirectory(
  directory: unknown
): { ok: true; real: string } | PathRejected {
  if (typeof directory !== 'string' || directory.length === 0 || directory.includes('\0'))
    return { ok: false, reason: 'directory must be a bounded path' }
  try {
    const abs = resolve(directory)
    const stat = lstatSync(abs)
    if (stat.isSymbolicLink() || !stat.isDirectory())
      return { ok: false, reason: 'destination must be a plain directory, not a link' }
    return { ok: true, real: realpathSync(abs) }
  } catch (error) {
    return { ok: false, reason: `destination validation failed: ${errorText(error)}` }
  }
}

function exportOne(
  sourceRoot: string,
  precomputed: ArtifactMeta,
  destinationDir: string,
  exportName: string
): Record<string, unknown> {
  const nameCheck = validateExportName(exportName)
  if (!nameCheck.ok) return { ok: false, rejectedBeforeWrite: true, reason: nameCheck.reason }
  const destCheck = validateDestinationDirectory(destinationDir)
  if (!destCheck.ok) return { ok: false, rejectedBeforeWrite: true, reason: destCheck.reason }
  const dest = resolve(destCheck.real, nameCheck.name)
  if (!inside(destCheck.real, dest))
    return {
      ok: false,
      rejectedBeforeWrite: true,
      reason: 'destination escapes selected directory',
    }
  if (existsSync(dest))
    return {
      ok: false,
      rejectedBeforeWrite: true,
      reason: 'destination already exists; never overwrite',
    }
  try {
    // Re-validate immediately before copying; read failures (for example a
    // file locked by another process) leave no destination file behind.
    const rechecked = validateArtifactPath(sourceRoot, precomputed.relPath)
    if (!rechecked.ok) return { ok: false, rejectedBeforeWrite: true, reason: rechecked.reason }
    const bytes = readFileSync(rechecked.target)
    writeFileSync(dest, bytes, { flag: 'wx' })
    const sha256 = createHash('sha256').update(readFileSync(dest)).digest('hex')
    return {
      ok: true,
      exportName: nameCheck.name,
      bytes: bytes.length,
      sha256,
      hashMatchesSourceMetadata: sha256 === precomputed.sha256,
      destinationUnderSelectedDirectory: inside(destCheck.real, dest),
    }
  } catch (error) {
    let partialRemoved = false
    try {
      if (existsSync(dest)) {
        rmSync(dest, { force: true })
        partialRemoved = true
      }
    } catch {
      /* probe-owned destination only */
    }
    return {
      ok: false,
      rejectedBeforeWrite: false,
      error: errorText(error).slice(0, 250),
      cleanFailureNoPartial: !existsSync(dest),
      partialRemoved,
    }
  }
}

function startExclusiveLock(
  lockScript: string,
  target: string
): Promise<{ child: ChildProcess; released: () => void; ready: boolean }> {
  return new Promise((resolvePromise) => {
    const escaped = target.replace(/'/g, "''")
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$f = [System.IO.File]::Open('${escaped}', [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)`,
      "[Console]::Out.WriteLine('W56_LOCKED')",
      '[Console]::Out.Flush()',
      'Start-Sleep -Seconds 30',
      '$f.Close()',
      '',
    ].join('\n')
    mkdirSync(join(lockScript, '..'), { recursive: true })
    writeFileSync(lockScript, script, 'utf8')
    let child: ChildProcess
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', lockScript],
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
      )
    } catch (error) {
      resolvePromise({
        child: undefined as any,
        ready: false,
        released: () => {},
        ...({ error: errorText(error) } as any),
      })
      return
    }
    let settled = false
    let output = ''
    let stderr = ''
    const done = (ready: boolean) => {
      if (settled) return
      settled = true
      resolvePromise({
        child,
        ready,
        released: () => {
          try {
            child.kill()
          } catch {
            /* best effort */
          }
        },
        ...(ready
          ? {}
          : ({ error: (stderr || output || 'lock helper exited').slice(0, 300) } as any)),
      })
    }
    child.stdout?.on('data', (chunk) => {
      output += String(chunk)
      if (output.includes('W56_LOCKED')) done(true)
    })
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('exit', () => done(false))
    child.on('error', (error) => {
      stderr += String(error)
      done(false)
    })
    setTimeout(() => done(output.includes('W56_LOCKED')), 10000)
  })
}

export async function runW5LocalFilesLab(
  ctx: Context
): Promise<{ summary: string; result: Record<string, unknown> }> {
  const lab = labDir()
  const w56 = join(lab, 'w56')
  const root = join(w56, 'artifacts')
  const pickedExportDir = join(w56, '导出 目标')
  const lockScript = join(w56, 'hold-lock.ps1')
  const result: any = {
    capturedAt: new Date().toISOString(),
    hostPid: process.pid,
    artifactRootLabel: 'DSH_HOME/probes/runtime-probe/lab/w56/artifacts',
    intendedPickedDirectoryLabel: 'DSH_HOME/probes/runtime-probe/lab/w56/导出 目标',
  }
  try {
    rmSync(w56, { recursive: true, force: true })
    mkdirSync(root, { recursive: true })
    // Two Unicode/space names, an unsupported binary, a text file with an
    // unsupported extension, a locked file, and a path longer than MAX_PATH.
    const unicodeRel = '报告 2026.txt'
    const jsonRel = '数据 结果.json'
    const binaryRel = '归档 数据.bin'
    const unknownRel = '备注.unknown'
    const lockedRel = '锁定 文件.txt'
    const longSegments = Array.from({ length: 5 }, (_, i) => `segment-${i + 1}-${'a'.repeat(32)}`)
    const longRel = `${longSegments.join('/')}/long-path-proof.txt`
    writeFileSync(join(root, unicodeRel), 'W56_UNICODE_OK\n第二行：本地文件预览\n', 'utf8')
    writeFileSync(
      join(root, jsonRel),
      JSON.stringify({ probe: 'w56', title: '数据 结果', unicode: '安全元数据' }),
      'utf8'
    )
    writeFileSync(join(root, binaryRel), Buffer.from([0, 1, 2, 3, 255, 254, 0, 16, 32, 64, 128]))
    writeFileSync(join(root, unknownRel), 'plain text but unsupported extension', 'utf8')
    writeFileSync(join(root, lockedRel), 'W56_LOCKED_FILE_CONTENT\n', 'utf8')
    const longTarget = join(root, ...longSegments, 'long-path-proof.txt')
    mkdirSync(join(root, ...longSegments), { recursive: true })
    writeFileSync(longTarget, 'W56_LONG_PATH_OK\n', 'utf8')
    result.longSourcePathLength = longTarget.length
    mkdirSync(pickedExportDir, { recursive: true })
    result.fixtures = {
      unicodeRelativePath: unicodeRel,
      unicodePathHasSpace: unicodeRel.includes(' '),
      unicodePathHasNonAscii: /[^\x00-\x7f]/.test(unicodeRel),
      jsonRelativePath: jsonRel,
      binaryRelativePath: binaryRel,
      unsupportedExtensionRelativePath: unknownRel,
      lockedRelativePath: lockedRel,
      longRelativePathLength: longRel.length,
      longAbsolutePathLength: longTarget.length,
    }

    // Previews: text/JSON content is safe-rendered in the probe UI; unsupported
    // formats show metadata only.
    const previews: Record<string, unknown> = {}
    previews.unicodeText = previewArtifact(root, unicodeRel)
    previews.unicodeJson = previewArtifact(root, jsonRel)
    previews.longPathText = previewArtifact(root, longRel)
    previews.unsupportedBinary = previewArtifact(root, binaryRel)
    previews.unsupportedExtension = previewArtifact(root, unknownRel)
    result.previews = previews

    // Invalid relative artifact paths must be rejected before any read.
    const invalidPreviewPaths = [
      '../outside.txt',
      '..\\outside.txt',
      'C:\\Windows\\win.ini',
      'sub/../../escape.txt',
      'artifacts/file.txt:ads',
      'CON',
      'bad.',
      'nested//empty.txt',
    ]
    result.invalidPreviewPaths = invalidPreviewPaths.map((p) => ({
      input: p,
      ...previewArtifact(root, p),
    }))

    // Locked-file case: hold an exclusive handle from a helper process while
    // preview and export attempt to read the stat-validated artifact.
    const lockedPre = inspectArtifact(root, lockedRel)
    result.lockedFile = { prevalidated: lockedPre.ok === true }
    if (lockedPre.ok) {
      const lock = await startExclusiveLock(lockScript, resolve(root, lockedRel))
      result.lockedFile.lockHelperReady = lock.ready
      if ((lock as any).error) result.lockedFile.lockHelperError = (lock as any).error
      try {
        result.lockedFile.previewWhileLocked = previewArtifact(root, lockedRel, lockedPre)
      } finally {
        // Export attempt while the lock is still held.
        result.lockedFile.exportWhileLocked = exportOne(
          root,
          lockedPre,
          pickedExportDir,
          'w56-locked.txt'
        )
        lock.released()
      }
      await new Promise((r) => setTimeout(r, 500))
    }

    // Path boundary negatives for export names/destination validation.
    result.invalidExportNames = [
      '../escape.txt',
      '..\\escape.txt',
      'sub/escape.txt',
      'C:\\escape.txt',
      'file.txt:ads',
      'CON',
      'trailing.',
    ].map((name) => ({ input: name, ...validateExportName(name) }))
    result.invalidDestinationDirectories = [
      'relative-not-absolute?',
      'Z:\\definitely-missing-w56-dir',
    ].map((dir) => ({ input: dir, ...validateDestinationDirectory(dir) }))

    // Official Desktop directory picker. The chosen folder is returned by the
    // Host controller; anything else is rejected. A cancelled picker gives a
    // clean blocked/unknown result instead of falling back to a guessed path.
    const picker = svc<any>(ctx, 'directoryPickerController')
    const capability = svc<any>(ctx, 'directoryPicker')
    try {
      result.pickerCapability = capability?.capability?.() ?? null
    } catch (error) {
      result.pickerCapabilityError = errorText(error)
    }
    result.pickerServiceAvailable = picker !== undefined && typeof picker.pick === 'function'
    let selectedDirectory: string | null = null
    if (result.pickerServiceAvailable) {
      try {
        selectedDirectory = await picker.pick(AbortSignal.timeout(300000))
      } catch (error) {
        result.pickerError = errorText(error).slice(0, 300)
      }
    }
    result.pickerReturnedValue = selectedDirectory !== null
    if (typeof selectedDirectory === 'string') {
      result.selectedDirectoryLabel = selectedDirectory.startsWith(labDir())
        ? selectedDirectory.replace(labDir(), 'DSH_HOME/probes/runtime-probe/lab')
        : '<outside-probe-lab>'
      const destCheck = validateDestinationDirectory(selectedDirectory)
      result.selectedDirectoryValidation = destCheck
      if (destCheck.ok) {
        const cases: Array<{ key: string; source: ArtifactMeta; exportName: string }> = []
        for (const [key, rel, exportName] of [
          ['unicodeText', unicodeRel, '导出 - 报告 2026.txt'],
          ['unicodeJson', jsonRel, '导出 数据 结果.json'],
          ['longPathText', longRel, 'w56-long-path-export.txt'],
          ['unsupportedBinary', binaryRel, 'w56-binary-export.bin'],
          ['unsupportedExtension', unknownRel, 'w56-unsupported-export.unknown'],
        ] as const) {
          const meta = inspectArtifact(root, rel)
          if (!meta.ok) {
            result[`exportSourceError_${key}`] = meta
          } else {
            cases.push({ key, source: meta, exportName })
          }
        }
        // Remove only files in the probe-owned picked directory from earlier
        // runs (the directory itself was just recreated under lab/w56).
        const exports: Record<string, unknown> = {}
        for (const item of cases)
          exports[item.key] = exportOne(root, item.source, selectedDirectory, item.exportName)
        result.exports = exports
        result.exportedDirectoryNames = readdirSync(selectedDirectory).sort()
        result.exportedFileCount = result.exportedDirectoryNames.length
        // Traversal/absolute name attempts against the validated selected dir.
        result.exportBoundaryRejections = [
          '../escape.txt',
          'nested/escape.txt',
          'C:\\escape.txt',
        ].map((name) => ({
          input: name,
          result: exportOne(root, cases[0].source, selectedDirectory, name),
        }))
      }
    }
    result.summaryFlags = {
      previewTextAndJsonContentShown:
        (previews.unicodeText as any).kind === 'text' &&
        (previews.unicodeJson as any).kind === 'text-json' &&
        (previews.unicodeJson as any).jsonValid === true,
      previewLongPathContentShown:
        (previews.longPathText as any).kind === 'text' &&
        (previews.longPathText as any).metadata?.sha256 !== undefined,
      binaryShowsMetadataOnly:
        (previews.unsupportedBinary as any).kind === 'metadata-only' &&
        (previews.unsupportedBinary as any).contentShown === false,
      unsupportedExtensionShowsMetadataOnly:
        (previews.unsupportedExtension as any).kind === 'metadata-only' &&
        (previews.unsupportedExtension as any).contentShown === false,
      invalidPreviewPathsRejected: result.invalidPreviewPaths.every(
        (item: any) => item.ok === false
      ),
      lockedPreviewDegradedSafely:
        result.lockedFile.lockHelperReady === true &&
        (result.lockedFile.previewWhileLocked as any)?.contentShown === false &&
        (result.lockedFile.previewWhileLocked as any)?.metadata?.sha256 !== undefined,
      lockedExportFailedCleanly:
        result.lockedFile.lockHelperReady === true &&
        (result.lockedFile.exportWhileLocked as any)?.ok === false &&
        (result.lockedFile.exportWhileLocked as any)?.cleanFailureNoPartial === true,
      invalidExportNamesRejected: result.invalidExportNames.every((item: any) => item.ok === false),
      exportRequiresValidPickerDirectory:
        result.pickerReturnedValue === true &&
        (result.selectedDirectoryValidation as any)?.ok === true,
      exportsHashesMatch:
        result.exports !== undefined &&
        Object.values(result.exports as Record<string, any>).every(
          (item) => item.ok === true && item.hashMatchesSourceMetadata === true
        ),
    }
    result.totalDurationMs = 0
    writeLab('w5-files.json', result)
    const flags = result.summaryFlags as any
    const summary = `previewText=${flags.previewTextAndJsonContentShown}; longPath=${flags.previewLongPathContentShown}; binaryMetadataOnly=${flags.binaryShowsMetadataOnly}; invalidRejected=${flags.invalidPreviewPathsRejected}; lockedPreviewSafe=${flags.lockedPreviewDegradedSafely}; lockedExportClean=${flags.lockedExportFailedCleanly}; picked=${result.pickerReturnedValue}; exportsHashes=${flags.exportsHashesMatch}; exportedFiles=${String(result.exportedFileCount ?? 'n/a')}`
    return { summary, result }
  } catch (error) {
    result.error = errorText(error)
    writeLab('w5-files.json', result)
    return { summary: `W5.6 local-files failed: ${errorText(error)}`, result }
  }
}
