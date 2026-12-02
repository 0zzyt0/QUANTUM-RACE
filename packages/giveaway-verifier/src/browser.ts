import { MAX_BYTES, verifyEnvelope } from './verify.js';
import './style.css';

const input = document.querySelector<HTMLInputElement>('#proof')!;
const result = document.querySelector<HTMLElement>('#result')!;
const status = document.querySelector<HTMLElement>('#status')!;

input.addEventListener('change', async () => {
  const file = input.files?.[0];
  if (!file) return;
  input.disabled = true;
  result.textContent = '';
  status.textContent = 'Verificando / Verifying…';
  try {
    if (file.size > MAX_BYTES) throw new Error('File too large');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    const report = await verifyEnvelope(text);
    result.textContent = JSON.stringify(report, null, 2);
    status.textContent =
      report.math === 'valid' && report.beacon === 'valid'
        ? 'Cálculo y firma válidos / Math and signature valid'
        : 'No verificado / Not verified';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Verification failed';
  } finally {
    input.disabled = false;
  }
});
