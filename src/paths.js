import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const dataDir = path.join(rootDir, 'data');
export const publicDir = path.join(rootDir, 'public');
export const audioDir = path.join(dataDir, 'audio');
