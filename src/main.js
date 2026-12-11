import { createRequire } from 'node:module';
import path from 'node:path';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Node ${process.versions.node} est trop ancien. Il faut Node 22.12 ou plus.`);
  process.exit(1);
}

const require = createRequire(import.meta.url);
const ffmpegPath = require('ffmpeg-static');
if (!ffmpegPath) {
  console.error('Le binaire ffmpeg est introuvable.');
  process.exit(1);
}

process.env.FFMPEG_PATH = ffmpegPath;
process.env.PATH = `${path.dirname(ffmpegPath)}${path.delimiter}${process.env.PATH || ''}`;

await import('./server.js');
