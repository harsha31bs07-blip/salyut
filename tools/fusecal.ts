// Calibration print: node --import ./tools/ts-ext.mjs tools/fusecal.ts [startDate] [days]
import { bandForDate, generateFuse, seedFor } from '../src/shared/fuse/index';

const start = process.argv[2] ?? '2026-12-01';
const days = Number(process.argv[3] ?? 14);
for (let i = 0; i < days; i++) {
  const d = new Date(Date.parse(start + 'T00:00:00Z') + i * 864e5).toISOString().slice(0, 10);
  const band = bandForDate(d);
  const t0 = Date.now();
  const g = generateFuse(seedFor(d), band);
  const ms = Date.now() - t0;
  console.log(
    g
      ? `${d} ${band.name} n=${g.board.pieces.length} tries=${g.tries} ${ms}ms winners=${g.sweeps.length} best=${g.best} median=${g.median} waves=${g.waves}`
      : `${d} ${band.name} FAILED ${ms}ms`,
  );
}
