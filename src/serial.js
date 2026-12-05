import { ESPLoader, Transport } from 'esptool-js';
import SparkMD5 from 'spark-md5';

export function choosePort(serial = navigator.serial) {
  return serial.requestPort();
}

export function firmwareSelection(replacement) {
  if (/\.bin$/i.test(replacement.name) && replacement.size > 0) return replacement;
}

export function parseAddress(value) {
  const normalized = value.trim();
  if (!/^(?:0x)?[0-9a-f]+$/i.test(normalized)) throw new Error('Enter a valid hex flash address, e.g. 0x0.');
  const address = parseInt(normalized, 16);
  if (address > 0xffffffff) throw new Error('Flash address is too large.');
  return address;
}

async function withLoader(port, write, operation) {
  const transport = new Transport(port);
  const loader = new ESPLoader({
    transport, baudrate: 115200,
    terminal: { clean() {}, write, writeLine: (line) => write(line + '\n') },
  });
  try {
    const description = await loader.main();
    const result = await operation(loader, { description, chip: loader.chip.CHIP_NAME });
    await loader.after('hard_reset');
    return result;
  } finally {
    if (port.readable || port.writable) await transport.disconnect();
  }
}

export function identifyChip(port, write) {
  return withLoader(port, write, (_, result) => result);
}

const partitionAddress = 0x8000;
const sectorSize = 0x1000;
const tableEnd = partitionAddress + 0xc00;
const md5 = (bytes) => SparkMD5.ArrayBuffer.hash(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
);

function readPartitions(data) {
  const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const partitions = [];
  let checksummed = false;
  for (let entry = partitionAddress; entry + 32 <= Math.min(tableEnd, data.length); entry += 32) {
    const record = data.subarray(entry, entry + 32);
    if (record.every((byte) => byte === 0xff)) {
      partitions.sort((a, b) => a.start - b.start);
      if (partitions.some(({ start }, i) => i > 0 && start < partitions[i - 1].end)) return null;
      return partitions.length ? partitions : null;
    }
    if (checksummed) return null;
    const magic = bytes.getUint16(entry, true);
    if (magic === 0xebeb) {
      const checksum = Array.from(record.subarray(16), (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (!record.subarray(2, 16).every((byte) => byte === 0xff) ||
          checksum !== md5(data.subarray(partitionAddress, entry))) return null;
      checksummed = true;
      continue;
    }
    if (magic !== 0x50aa) return null;
    const type = record[2], subtype = record[3];
    const start = bytes.getUint32(entry + 4, true);
    const size = bytes.getUint32(entry + 8, true);
    const end = start + size;
    const primaryMetadata = subtype === 0 && (type === 2 || type === 3);
    if (!size || end > 0x100000000 || start % (type === 0 ? 0x10000 : sectorSize) ||
        (!primaryMetadata && start < partitionAddress + sectorSize)) return null;
    partitions.push({ start, end, keep: type === 1 && (subtype === 2 || subtype === 4) });
  }
  return null;
}

export function flashRegions(data, address, eraseAll) {
  const raw = [{ data, address }];
  if (eraseAll || address !== 0) return raw;
  const partitions = readPartitions(data);
  if (!partitions) return raw;

  const regions = [];
  let cursor = 0;
  for (const { start, end, keep } of partitions) {
    if (start >= data.length) break;
    if (!keep) continue;
    if (cursor < start) regions.push({ address: cursor, data: data.subarray(cursor, start) });
    // A sector erase would also touch any NVS bytes in its last sector.
    cursor = Math.ceil(end / sectorSize) * sectorSize;
  }
  if (cursor < data.length) regions.push({ address: cursor, data: data.subarray(cursor) });
  return regions;
}

export async function flashFirmware(port, data, address, write, progress, { verify, eraseAll, expectedChip } = {}) {
  return withLoader(port, write, async (loader, { chip }) => {
    if (expectedChip && chip !== expectedChip) {
      throw new Error(`Connected chip is ${chip}; the selected board requires ${expectedChip}. No firmware was written.`);
    }
    const fileArray = flashRegions(data, address, eraseAll);
    if (!loader.IS_STUB && fileArray[0].data.length !== data.length) {
      throw new Error('The flash stub is required to preserve data when writing a merged image.');
    }
    await loader.writeFlash({
      fileArray, flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
      eraseAll: Boolean(eraseAll), compress: true,
      reportProgress: (index, written, total) => progress(100 * (index + written / total) / fileArray.length),
      ...(verify ? { calculateMD5Hash: md5 } : {}),
    });
  });
}

export async function openMonitor(port, baudRate, onText, onEnd) {
  await port.open({ baudRate });
  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  let stopped = false;
  const reading = (async () => {
    let error;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        onText(decoder.decode(value, { stream: true }));
      }
      onText(decoder.decode());
    } catch (cause) {
      error = cause;
    } finally {
      reader.releaseLock();
      if (port.readable || port.writable) {
        try { await port.close(); } catch (cause) { error ??= cause; }
      }
      onEnd(error);
    }
  })();
  return {
    async stop() {
      if (!stopped) {
        stopped = true;
        try { await reader.cancel(); } catch {}
      }
      await reading;
    },
    async send(value) {
      const writer = port.writable.getWriter();
      try { await writer.write(new TextEncoder().encode(value + '\n')); }
      finally { writer.releaseLock(); }
    },
  };
}
