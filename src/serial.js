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

// Arduino-ESP32's merged image stores these components at their flash offsets.
const partitionAddress = 0x8000;
const appAddress = 0x10000;
const imageMagic = 0xe9;
const partitionMagic = 0x50aa;

function imageEnd(bytes, start, limit) {
  const segments = bytes.getUint8(start + 1);
  let end = start + 24;
  if (bytes.getUint8(start) !== imageMagic || !segments || segments > 16 ||
      end > limit || bytes.getUint8(start + 23) > 1) {
    throw new Error('Invalid ESP32 image header in merged firmware.');
  }
  for (let i = 0; i < segments; i++) {
    if (end + 8 > limit) throw new Error('Truncated ESP32 image in merged firmware.');
    end += 8 + bytes.getUint32(end + 4, true);
  }
  // The checksum is the last byte of the next 16-byte block, followed by an optional digest.
  end += 16 - ((end - start) % 16) + (bytes.getUint8(start + 23) ? 32 : 0);
  if (end > limit) throw new Error('Truncated ESP32 image in merged firmware.');
  return end;
}

export function flashRegions(data, address, bootloaderAddress, eraseAll) {
  const raw = [{ data, address }];
  if (eraseAll || address !== 0 || data.length < appAddress ||
      (data[0] !== imageMagic && data[0x1000] !== imageMagic)) return raw;
  const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (bytes.getUint16(partitionAddress, true) !== partitionMagic) return raw;

  let appSize;
  for (let entry = partitionAddress; entry < partitionAddress + 0xc00; entry += 32) {
    if (bytes.getUint16(entry, true) !== partitionMagic) break;
    if (bytes.getUint8(entry + 2) === 0 && bytes.getUint32(entry + 4, true) === appAddress) {
      appSize = bytes.getUint32(entry + 8, true);
      break;
    }
  }
  if (!appSize || ![0, 0x1000].includes(bootloaderAddress) || data.length < appAddress + 24) {
    throw new Error('Merged firmware has no supported bootloader or application layout.');
  }
  const bootloaderEnd = imageEnd(bytes, bootloaderAddress, partitionAddress);
  const appEnd = imageEnd(bytes, appAddress, Math.min(data.length, appAddress + appSize));
  return [
    { address: bootloaderAddress, data: data.subarray(bootloaderAddress, bootloaderEnd) },
    { address: partitionAddress, data: data.subarray(partitionAddress, partitionAddress + 0xc00) },
    { address: appAddress, data: data.subarray(appAddress, appEnd) },
  ];
}

export async function flashFirmware(port, data, address, write, progress, { verify, eraseAll, expectedChip } = {}) {
  return withLoader(port, write, async (loader, { chip }) => {
    if (expectedChip && chip !== expectedChip) {
      throw new Error(`Connected chip is ${chip}; the selected board requires ${expectedChip}. No firmware was written.`);
    }
    const fileArray = flashRegions(data, address, loader.chip.BOOTLOADER_FLASH_OFFSET, eraseAll);
    if (fileArray.length > 1 && !loader.IS_STUB) {
      throw new Error('The flash stub is required to preserve data when writing a merged image.');
    }
    await loader.writeFlash({
      fileArray, flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
      eraseAll: Boolean(eraseAll), compress: true,
      reportProgress: (index, written, total) => progress(100 * (index + written / total) / fileArray.length),
      ...(verify ? { calculateMD5Hash: (bytes) => SparkMD5.ArrayBuffer.hash(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      ) } : {}),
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
