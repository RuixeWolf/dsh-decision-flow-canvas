import { cpSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(projectRoot, 'src', 'infrastructure', 'db', 'migrations')
const targetRoot =
  process.argv[2] === undefined ? join(projectRoot, 'dist') : resolve(process.argv[2])
const target = join(targetRoot, 'infrastructure', 'db', 'migrations')

mkdirSync(target, { recursive: true })
cpSync(source, target, { recursive: true })
