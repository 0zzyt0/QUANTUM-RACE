import { LiveMining } from './LiveMining';

interface MiningPageProps {
  onOpenObs?: () => void;
}

/**
 * Minería Loca live desktop console wired directly to the Rust engine (`SQP-047b` / `SQP-067`).
 */
export function MiningPage(props: MiningPageProps) {
  return <LiveMining {...props} />;
}
