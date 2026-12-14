"use strict";

const zlib = require("node:zlib");

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const ZIP64_LIMIT = 0xffffffff;
const ZIP64_COUNT = 0xffff;

const DEFAULT_LIMITS = Object.freeze({
  maxEntries: 4096,
  maxEntrySize: 256 * 1024 * 1024,
  maxTotalSize: 1024 * 1024 * 1024,
  maxCompressionRatio: 1000,
});

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

class ZipError extends Error {
  constructor(message) {
    super(message);
    this.name = "ZipError";
  }
}

function ensureRange(buffer, offset, length, description) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > buffer.length) {
    throw new ZipError(`Truncated ZIP while reading ${description}`);
  }
}

function decodeName(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ZipError("ZIP entry name is not valid UTF-8");
  }
}

function validateEntryName(name, directory) {
  if (!name) throw new ZipError("ZIP entry has an empty name");
  if (name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[a-zA-Z]:/.test(name)) {
    throw new ZipError(`Unsafe ZIP entry path: ${JSON.stringify(name)}`);
  }
  const pathPart = directory ? name.slice(0, -1) : name;
  const components = pathPart.split("/");
  if (components.some((part) => !part || part === "." || part === "..")) {
    throw new ZipError(`Unsafe ZIP entry path: ${JSON.stringify(name)}`);
  }
}

function findEocd(buffer) {
  const earliest = Math.max(0, buffer.length - 22 - 65535);
  for (let offset = buffer.length - 22; offset >= earliest; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== EOCD_SIG) continue;
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === buffer.length) return offset;
  }
  throw new ZipError("Not a readable ZIP: end of central directory not found");
}

function readZip(input, options = {}) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const limits = { ...DEFAULT_LIMITS, ...options };
  if (buffer.length < 22) throw new ZipError("Not a readable ZIP: archive is too small");

  const eocd = findEocd(buffer);
  const disk = buffer.readUInt16LE(eocd + 4);
  const centralDisk = buffer.readUInt16LE(eocd + 6);
  const diskEntries = buffer.readUInt16LE(eocd + 8);
  const count = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== count) {
    throw new ZipError("Multi-disk ZIP archives are not supported");
  }
  if (count === ZIP64_COUNT || centralSize === ZIP64_LIMIT || centralOffset === ZIP64_LIMIT) {
    throw new ZipError("ZIP64 archives are not supported by this profile");
  }
  if (count > limits.maxEntries) {
    throw new ZipError(`ZIP has ${count} entries; limit is ${limits.maxEntries}`);
  }
  ensureRange(buffer, centralOffset, centralSize, "central directory");
  if (centralOffset + centralSize > eocd) {
    throw new ZipError("ZIP central directory overlaps its end record");
  }

  const files = new Map();
  const names = new Set();
  let cursor = centralOffset;
  let totalSize = 0;

  for (let index = 0; index < count; index += 1) {
    ensureRange(buffer, cursor, 46, `central directory entry ${index}`);
    if (buffer.readUInt32LE(cursor) !== CENTRAL_SIG) {
      throw new ZipError(`Corrupt ZIP central directory at entry ${index}`);
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const entryDisk = buffer.readUInt16LE(cursor + 34);
    const externalAttributes = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const recordLength = 46 + nameLength + extraLength + commentLength;
    ensureRange(buffer, cursor, recordLength, `central directory entry ${index}`);
    if (cursor + recordLength > centralOffset + centralSize) {
      throw new ZipError("ZIP central directory entry exceeds the declared directory");
    }
    if ([compressedSize, size, localOffset].includes(ZIP64_LIMIT) || entryDisk === ZIP64_COUNT) {
      throw new ZipError("ZIP64 entries are not supported by this profile");
    }
    if (entryDisk !== 0) throw new ZipError("Multi-disk ZIP entries are not supported");
    if ((flags & 0x2041) !== 0) throw new ZipError("Encrypted ZIP entries are not supported");
    if (method !== 0 && method !== 8) {
      throw new ZipError(`Unsupported ZIP compression method ${method} at entry ${index}`);
    }
    if (size > limits.maxEntrySize) {
      throw new ZipError(`ZIP entry ${index} expands to ${size} bytes; limit is ${limits.maxEntrySize}`);
    }
    totalSize += size;
    if (totalSize > limits.maxTotalSize) {
      throw new ZipError(`ZIP expanded size exceeds ${limits.maxTotalSize} bytes`);
    }
    if (size > 1024 * 1024 && (compressedSize === 0 || size / compressedSize > limits.maxCompressionRatio)) {
      throw new ZipError(`ZIP entry ${index} exceeds the compression-ratio limit`);
    }
    if (method === 0 && compressedSize !== size) {
      throw new ZipError(`Stored ZIP entry ${index} has inconsistent sizes`);
    }

    const name = decodeName(buffer.subarray(cursor + 46, cursor + 46 + nameLength));
    const directory = name.endsWith("/");
    validateEntryName(name, directory);
    if (names.has(name)) throw new ZipError(`Duplicate ZIP entry: ${name}`);
    names.add(name);

    const unixType = (externalAttributes >>> 16) & 0xf000;
    if (unixType === 0xa000) throw new ZipError(`Symbolic-link ZIP entry is not allowed: ${name}`);

    ensureRange(buffer, localOffset, 30, `local header for ${name}`);
    if (buffer.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new ZipError(`Corrupt ZIP local header for ${name}`);
    }
    const localFlags = buffer.readUInt16LE(localOffset + 6);
    const localMethod = buffer.readUInt16LE(localOffset + 8);
    const localCrc = buffer.readUInt32LE(localOffset + 14);
    const localCompressedSize = buffer.readUInt32LE(localOffset + 18);
    const localSize = buffer.readUInt32LE(localOffset + 22);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    ensureRange(buffer, localOffset, 30 + localNameLength + localExtraLength, `local header for ${name}`);
    const localName = decodeName(buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength));
    if (localName !== name || localMethod !== method || localFlags !== flags) {
      throw new ZipError(`ZIP local and central headers disagree for ${name}`);
    }
    if ((flags & 0x0008) === 0 && (localCrc !== crc || localCompressedSize !== compressedSize || localSize !== size)) {
      throw new ZipError(`ZIP local and central sizes or CRC disagree for ${name}`);
    }
    ensureRange(buffer, dataStart, compressedSize, `data for ${name}`);

    if (!directory) {
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      let data;
      try {
        data = method === 0
          ? Buffer.from(compressed)
          : zlib.inflateRawSync(compressed, { maxOutputLength: size + 1 });
      } catch (error) {
        throw new ZipError(`Cannot decompress ${name}: ${error.message}`);
      }
      if (data.length !== size) {
        throw new ZipError(`Size mismatch for ${name}: got ${data.length}, expected ${size}`);
      }
      if (crc32(data) !== crc) throw new ZipError(`CRC mismatch for ${name}`);
      files.set(name, { name, data, size, compressedSize, method });
    }
    cursor += recordLength;
  }

  if (cursor !== centralOffset + centralSize) {
    throw new ZipError("ZIP central directory size does not match its entries");
  }
  return files;
}

module.exports = { ZipError, readZip, crc32, DEFAULT_LIMITS };
