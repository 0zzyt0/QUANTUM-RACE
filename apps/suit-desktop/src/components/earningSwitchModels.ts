import type { EarningSwitch } from '../ipc';

/** Display order of the earning switches (SQP-061). */
export const EARNING_SWITCHES: readonly EarningSwitch[] = ['qc', 'tickets'];

/** i18n key for an `economy_*_earning_control*` failure. */
export function earningSwitchErrorKey(code: string | undefined, op: 'load' | 'save'): string {
  switch (code) {
    case 'CONFLICT':
      return 'earning.errors.databaseNotReady';
    case 'INVALID_ARGUMENT':
      return 'earningSwitch.errors.clock';
    case 'INVALID_STATE_TRANSITION':
      return 'earningSwitch.errors.window';
    case 'INTEGRITY_ERROR':
      return 'earningSwitch.errors.integrity';
    default:
      return op === 'load' ? 'earningSwitch.errors.load' : 'earningSwitch.errors.save';
  }
}
