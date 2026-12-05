import { ESPLoader, Transport } from 'esptool-js';

export function parseAddress(value) {
  const normalized = value.trim();
  if (!/^(?:0x)?[0-9a-f]+$/i.test(normalized)) throw new Error('Enter a valid hex flash address, e.g. 0x0.');
  const address = parseInt(normalized, 16);
  if (address > 0xffffffff) throw new Error('Flash address is too large.');
  return address;
}

export async function flashFirmware(port, data, address, write, progress) {
  const transport = new Transport(port);
  const loader = new ESPLoader({
    transport, baudrate: 115200,
    terminal: { clean() {}, write, writeLine: (line) => write(line + '\n') },
  });
  try {
    await loader.main();
    await loader.writeFlash({
      fileArray: [{ data, address }], flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
      eraseAll: false, compress: true, reportProgress: (_, written, total) => progress(100 * written / total),
    });
    await loader.after('hard_reset');
  } finally {
    if (port.readable || port.writable) await transport.disconnect();
  }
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
