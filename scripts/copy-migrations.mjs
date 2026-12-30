import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(projectRoot, 'src', 'infrastructure', 'db', 'migrations');
const target = join(projectRoot, 'dist', 'infrastructure', 'db', 'migrations');

mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });
