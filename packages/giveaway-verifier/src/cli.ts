import { open } from 'node:fs/promises';
import { MAX_BYTES, verifyEnvelope } from './verify.js';

async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path || process.argv.length !== 3) {
    console.error('Usage: pnpm --filter @quantum-race/giveaway-verifier verify <envelope.json>');
    process.exitCode = 2;
    return;
  }
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > MAX_BYTES) throw new Error('File too large');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset));
    const report = await verifyEnvelope(text);
    console.log(JSON.stringify(report, null, 2));
    console.log('Publication timing, eligibility and operator conduct are NOT verified.');
    process.exitCode = report.math === 'valid' && report.beacon === 'valid' ? 0 : 1;
  } finally {
    await file.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Cannot read verification file');
  process.exitCode = 2;
});
