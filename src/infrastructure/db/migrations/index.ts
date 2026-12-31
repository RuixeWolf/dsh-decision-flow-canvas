import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { DatabaseKind } from '../../../shared/vocabulary.js'

export interface MigrationDefinition {
  readonly version: number
  readonly name: string
  readonly checksum: string
  readonly sql: string
}

function sha256(source: string): string {
  return createHash('sha256').update(source, 'utf8').digest('hex')
}

function loadMigration(relativePath: string, version: number, name: string): MigrationDefinition {
  const sql = readFileSync(new URL(`./${relativePath}`, import.meta.url), 'utf8').replaceAll(
    '\r\n',
    '\n'
  )
  return Object.freeze({
    version,
    name,
    checksum: sha256(sql),
    sql,
  })
}

export const GLOBAL_MIGRATIONS: readonly MigrationDefinition[] = Object.freeze([
  loadMigration('global/001_init.sql', 1, '001_init'),
  loadMigration('global/002_workflow_creation.sql', 2, '002_workflow_creation'),
])

export const WORKFLOW_MIGRATIONS: readonly MigrationDefinition[] = Object.freeze([
  loadMigration('workflow/001_core.sql', 1, '001_core'),
  loadMigration('workflow/002_integrity.sql', 2, '002_integrity'),
  loadMigration('workflow/003_single_root.sql', 3, '003_single_root'),
])

export function migrationsFor(kind: DatabaseKind): readonly MigrationDefinition[] {
  return kind === 'global' ? GLOBAL_MIGRATIONS : WORKFLOW_MIGRATIONS
}

export function latestMigrationVersion(kind: DatabaseKind): number {
  const migrations = migrationsFor(kind)
  return migrations[migrations.length - 1]?.version ?? 0
}

export function migrationFor(kind: DatabaseKind, version: number): MigrationDefinition | null {
  return migrationsFor(kind).find((migration) => migration.version === version) ?? null
}
