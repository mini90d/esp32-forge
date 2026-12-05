import { ESPLoader, Transport } from 'esptool-js';
import SparkMD5 from 'spark-md5';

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

export async function flashFirmware(port, data, address, write, progress, { verify, eraseAll, expectedChip } = {}) {
  return withLoader(port, write, async (loader, { chip }) => {
    if (expectedChip && chip !== expectedChip) {
      throw new Error(`Connected chip is ${chip}; the selected board requires ${expectedChip}. No firmware was written.`);
    }
    await loader.writeFlash({
      fileArray: [{ data, address }], flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
      eraseAll: Boolean(eraseAll), compress: true, reportProgress: (_, written, total) => progress(100 * written / total),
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
