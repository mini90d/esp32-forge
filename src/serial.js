import { ESPLoader, Transport } from 'esptool-js';
import SparkMD5 from 'spark-md5';

export function choosePort(serial = navigator.serial) {
  return serial.requestPort();
}

export async function chooseFlashPort(
  { eraseAll }, serial = navigator.serial,
  confirmErase = () => confirm('Erase ALL flash contents, including settings and saved data, before writing?'),
) {
  const device = await choosePort(serial);
  if (eraseAll && !confirmErase()) return;
  return device;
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
const defaultAppAddress = 0x10000;
const imageMagic = 0xe9;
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
    partitions.push({ start, end, type, subtype });
  }
  return null;
}

async function appImageEnd(data, start, limit, flashAddress) {
  const fail = (reason) => {
    throw new Error(`Invalid ESP app at 0x${flashAddress.toString(16)}: ${reason}. No firmware was written.`);
  };
  const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data[start] !== imageMagic) fail('bad image magic');
  const segmentCount = data[start + 1];
  const hashAppended = data[start + 23];
  let cursor = start + 24;
  if (cursor > limit) fail('truncated image header');
  if (!segmentCount || segmentCount > 16 || hashAppended > 1) fail('malformed image header');
  let checksum = 0xef;
  for (let i = 0; i < segmentCount; i++) {
    if (cursor + 8 > limit) fail('truncated segment header');
    const size = bytes.getUint32(cursor + 4, true);
    cursor += 8;
    const end = cursor + size;
    if (end > limit) fail('segment exceeds the file or partition');
    for (; cursor < end; cursor++) checksum ^= data[cursor];
  }
  const checksumEnd = start + (Math.floor((cursor - start) / 16) + 1) * 16;
  const end = checksumEnd + (hashAppended ? 32 : 0);
  if (end > limit) fail('truncated checksum or SHA-256 digest');
  if (data[checksumEnd - 1] !== checksum) fail('checksum mismatch');
  if (hashAppended) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data.subarray(start, checksumEnd)));
    if (!digest.every((byte, i) => byte === data[checksumEnd + i])) fail('SHA-256 digest mismatch');
  }
  return end;
}

export async function flashRegions(data, address, eraseAll, bootloaderAddress = 0x1000) {
  const raw = [{ data, address }];
  if (eraseAll) return raw;
  const partitions = address === 0 ? readPartitions(data) : null;
  if (!partitions) {
    const appOffset = defaultAppAddress - address;
    if (appOffset >= 0 && data[appOffset] === imageMagic) {
      await appImageEnd(data, appOffset, data.length, defaultAppAddress);
    }
    return raw;
  }

  const regions = [];
  const bootloader = data.subarray(bootloaderAddress, partitionAddress);
  if (bootloader.some((byte) => byte !== 0xff)) regions.push({ address: bootloaderAddress, data: bootloader });
  regions.push({ address: partitionAddress, data: data.subarray(partitionAddress, partitionAddress + sectorSize) });
  for (const { start, end, type, subtype } of partitions) {
    if (start >= data.length) break;
    const limit = Math.min(end, data.length);
    if (type === 0) {
      let payloadEnd = limit;
      while (payloadEnd > start && data[payloadEnd - 1] === 0xff) payloadEnd--;
      if (payloadEnd === start) continue;
      const appEnd = await appImageEnd(data, start, limit, start);
      const writeEnd = Math.min(limit, Math.max(appEnd, Math.ceil(payloadEnd / sectorSize) * sectorSize));
      regions.push({ address: start, data: data.subarray(start, writeEnd) });
    } else if (type === 1 && subtype === 0) {
      regions.push({ address: start, data: data.subarray(start, limit) });
    }
  }
  return regions;
}

export async function flashFirmware(port, data, address, write, progress, { verify, eraseAll, expectedChip } = {}) {
  return withLoader(port, write, async (loader, { chip }) => {
    if (expectedChip && chip !== expectedChip) {
      throw new Error(`Connected chip is ${chip}; the selected board requires ${expectedChip}. No firmware was written.`);
    }
    const fileArray = await flashRegions(data, address, eraseAll, loader.chip.BOOTLOADER_FLASH_OFFSET);
    if (!loader.IS_STUB && fileArray[0].data !== data) {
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
