import { t, type MessageKey } from './i18n';
import type { Verdict, VerdictCode } from './page-events';

const KEYS: Record<VerdictCode, MessageKey> = {
  main: 'statusMain',
  ok: 'statusOk',
  starting: 'statusStarting',
  waiting: 'statusWaiting',
  elsewhere: 'statusElsewhere',
  fatal: 'statusFatal',
  'install-failed': 'statusInstallFailed',
  'worker-failed': 'statusWorkerFailed',
  'worker-unisolated': 'statusWorkerUnisolated',
  'helper-failed': 'statusHelperFailed',
};

/** Human sentence for a health verdict. */
export function statusText(v: Verdict | null): string {
  return v ? t(KEYS[v.code] ?? 'statusWaiting') : t('statusWaiting');
}
