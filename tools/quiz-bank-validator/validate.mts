/**
 * Validate a STAR CITIZEN QUIZ! question bank locally.
 *
 *   pnpm quiz:validate path/to/bank.json
 *
 * Real banks contain the answers: keep them OUT of the repository (see .gitignore).
 * Exit code 1 when the bank has blocking errors.
 */
import { readFileSync } from 'node:fs';
import { validateBank } from '@quantum-race/quiz-engine';

const file = process.argv[2];
if (!file) {
  console.error('usage: pnpm quiz:validate <bank.json>');
  process.exit(2);
}
const report = validateBank(JSON.parse(readFileSync(file, 'utf8')));
if (report.stats) {
  console.log(`Questions: ${report.stats.questions}`);
  console.log('Per level:', report.stats.perLevel);
  console.log('Per category:', report.stats.perCategory);
  console.log('Correct-letter distribution:', report.stats.correctLetterDistribution);
}
for (const e of report.errors)
  console.log(`ERROR   ${e.questionId ?? '-'}  ${e.code}  ${e.message}`);
for (const w of report.warnings)
  console.log(`WARNING ${w.questionId ?? '-'}  ${w.code}  ${w.message}`);
console.log(report.ok ? '\n✔ Bank is usable.' : '\n✘ Bank has blocking errors.');
process.exit(report.ok ? 0 : 1);
