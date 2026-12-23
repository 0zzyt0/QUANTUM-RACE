import { LiveDataHack } from './LiveDataHack';

interface DataHackPageProps {
  onOpenObs?: () => void;
}

/**
 * DataHack live desktop console wired directly to the Rust engine (`SQP-048` / `SQP-067`).
 */
export function DataHackPage(props: DataHackPageProps) {
  return <LiveDataHack {...props} />;
}
