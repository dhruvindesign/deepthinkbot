import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'data',
  '.git',
  '.next',
  '.cache',
  '.aistudio',
]);

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function shouldExcludeFile(name: string): boolean {
  if (name === '.DS_Store') return true;
  if (name.endsWith('.log') || name.endsWith('.zip')) return true;
  if (name.startsWith('.env') && name !== '.env.example') return true;
  return false;
}

async function collectFiles(rootDir: string, currentDir: string, out: string[]): Promise<void> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const absPath = path.resolve(currentDir, entry.name);
    if (!absPath.startsWith(rootDir + path.sep)) continue;
    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      await collectFiles(rootDir, absPath, out);
    } else if (entry.isFile()) {
      if (shouldExcludeFile(entry.name)) continue;
      out.push(absPath);
    }
  }
}

export async function buildProjectZip(rootDir: string): Promise<{ buffer: Buffer; fileCount: number }> {
  const normalizedRoot = path.resolve(rootDir);
  const absFiles: string[] = [];
  await collectFiles(normalizedRoot, normalizedRoot, absFiles);

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  // Fixed DOS timestamp for deterministic archives (2026-01-01 00:00:00)
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const absPath of absFiles) {
    const relPath = path.relative(normalizedRoot, absPath).split(path.sep).join('/');
    const nameBuf = Buffer.from(relPath, 'utf8');
    const rawData = await fs.readFile(absPath);
    const compressed = zlib.deflateRawSync(rawData, { level: 6 });
    const checksum = crc32(rawData);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);          // version needed
    localHeader.writeUInt16LE(0x0800, 6);      // UTF-8 flag
    localHeader.writeUInt16LE(8, 8);           // DEFLATE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);          // extra field length

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + name)
    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(0x0314, 4);         // version made by (Unix, 2.0)
    cdHeader.writeUInt16LE(20, 6);             // version needed
    cdHeader.writeUInt16LE(0x0800, 8);         // UTF-8 flag
    cdHeader.writeUInt16LE(8, 10);             // DEFLATE
    cdHeader.writeUInt16LE(dosTime, 12);
    cdHeader.writeUInt16LE(dosDate, 14);
    cdHeader.writeUInt32LE(checksum, 16);
    cdHeader.writeUInt32LE(compressed.length, 20);
    cdHeader.writeUInt32LE(rawData.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);             // extra len
    cdHeader.writeUInt16LE(0, 32);             // comment len
    cdHeader.writeUInt16LE(0, 34);             // disk start
    cdHeader.writeUInt16LE(0, 36);             // internal attrs
    cdHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs (-rw-r--r--)
    cdHeader.writeUInt32LE(offset, 42);        // local header offset

    centralParts.push(cdHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);                    // disk number
  eocd.writeUInt16LE(0, 6);                    // cd start disk
  eocd.writeUInt16LE(absFiles.length, 8);      // entries on disk
  eocd.writeUInt16LE(absFiles.length, 10);     // total entries
  eocd.writeUInt32LE(centralBuf.length, 12);   // central dir size
  eocd.writeUInt32LE(offset, 16);              // central dir offset
  eocd.writeUInt16LE(0, 20);                   // comment length

  return {
    buffer: Buffer.concat([...localParts, centralBuf, eocd]),
    fileCount: absFiles.length,
  };
}
