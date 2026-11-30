// Writes the daily pack (src/server/pack.json) and a calibration report (dist/calibration.html).
//   npm run pack -- [--to 2027-03-31] [--from DATE] [--start DATE] [--fresh]
// Days before --from (default: tomorrow, UTC) are kept from the existing pack, so a published puzzle never changes.
// --fresh ignores the existing pack (only before launch).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import {
  BANDS,
  addDays,
  buildDays,
  checkPack,
  dayPasses,
  difficulty,
  makeSolver,
  parseCanon,
  type Node,
  type Pack,
  type PackDay,
} from '../src/shared/engine/index';

const { values: a } = parseArgs({
  options: {
    to: { type: 'string', default: '2027-03-31' },
    from: { type: 'string' },
    start: { type: 'string' },
    fresh: { type: 'boolean', default: false },
    out: { type: 'string', default: 'src/server/pack.json' },
    report: { type: 'string', default: 'dist/calibration.html' },
  },
});

const today = new Date().toISOString().slice(0, 10);
const old: Pack | null = !a.fresh && existsSync(a.out) ? (JSON.parse(readFileSync(a.out, 'utf8')) as Pack) : null;
const start = a.start ?? old?.days[0]?.date ?? today;
const keepBefore = a.from ?? addDays(today, 1);
let kept = (old?.days ?? []).filter((d) => d.date >= start && d.date < keepBefore);
if (kept[0] && kept[0].date !== start) kept = [];
const from = kept.length ? addDays(kept.at(-1)!.date, 1) : start;
let bandsFrom = start;
for (const d of kept) if (!dayPasses(d)) bandsFrom = addDays(d.date, 1);

type Info = { tries: number; ms: number; attempt: number };
const info = new Map<string, Info>();
const t0 = Date.now();
console.log(`pack ${start}..${a.to}: keeping ${kept.length} days, generating ${from}..${a.to}`);
const days = buildDays(kept, from, a.to, {
  solver: makeSolver(),
  onDay: (d, i) => {
    info.set(d.date, i);
    if (d.date.endsWith('-01')) console.log(`  ${d.date}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  },
});
const pack: Pack = { bandsFrom, days: [...kept, ...days] };
const problems = checkPack(pack);
if (problems.length) {
  console.error(`${problems.length} problems, nothing written:\n` + problems.slice(0, 20).join('\n'));
  process.exit(1);
}

mkdirSync(dirname(a.out), { recursive: true });
writeFileSync(
  a.out,
  `{\n  "bandsFrom": ${JSON.stringify(bandsFrom)},\n  "days": [\n` +
    pack.days.map((d) => '    ' + JSON.stringify(d)).join(',\n') +
    '\n  ]\n}\n',
);

// ---- summary ----

const med = (xs: number[]): number => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)] ?? NaN;
const oneIn = (share: number): string => (share > 0 ? '1 in ' + Math.round(1 / share).toLocaleString('en') : '-');
const rows = pack.days.map((d, n) => ({ d, n: n + 1, x: difficulty({ ways: d.ways, hangings: d.hangings }), i: info.get(d.date) }));
const order = [1, 2, 3, 4, 5, 6, 0].map((i) => BANDS[i]!);
const summary = order.map((band) => {
  const rs = rows.filter((r) => r.d.band === band.name);
  const Ks = rs.map((r) => r.x.K);
  const made = rs.flatMap((r) => (r.i ? [r.i] : []));
  return {
    band: band.name,
    days: rs.length,
    K: rs.length ? `${Math.min(...Ks)}-${med(Ks)}-${Math.max(...Ks)}` : '-',
    share: oneIn(med(rs.map((r) => r.x.share))),
    swap: rs.length ? Math.round((100 * rs.filter((r) => r.x.swapAha).length) / rs.length) + '%' : '-',
    top: med(rs.map((r) => r.x.topVariety)),
    tries: med(made.map((i) => i.tries)),
    ms: made.length ? `${med(made.map((i) => i.ms))}/${Math.max(...made.map((i) => i.ms))}` : '-',
    retries: made.filter((i) => i.attempt > 0).length,
  };
});
console.log(`wrote ${a.out}: ${pack.days.length} days, ${days.length} new, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log('band  days  K min-med-max  share med  swap  top med  tries med  ms med/max  reseeded');
for (const s of summary)
  console.log(
    [s.band.padEnd(4), String(s.days).padStart(4), s.K.padStart(14), s.share.padStart(10), s.swap.padStart(5),
      String(s.top).padStart(8), String(s.tries).padStart(10), s.ms.padStart(11), String(s.retries).padStart(9)].join('  '),
  );

// ---- report ----

const f = (x: number): number => Math.round(x * 10) / 10;
interface Box { svg: string; l: number; r: number; h: number }

/** A way as an SVG tree hanging from (0, 0). Bars stretch so neighbouring sub-mobiles don't overlap. */
function draw(n: Node): Box {
  if (n.t === 'p') {
    const r = 5 + 2.2 * n.w;
    return {
      svg: `<line x1="0" y1="0" x2="0" y2="4"/><circle cx="0" cy="${f(4 + r)}" r="${f(r)}"/><text x="0" y="${f(8 + r)}">${n.w}</text>`,
      l: -r,
      r,
      h: 4 + 2 * r,
    };
  }
  const kids = n.hooks.map((x) => ({ x, b: draw(n.kids.find((k) => k.pos === x)!.node) }));
  let u = 9;
  for (let j = 1; j < kids.length; j++)
    u = Math.max(u, (kids[j - 1]!.b.r - kids[j]!.b.l + 6) / (kids[j]!.x - kids[j - 1]!.x));
  const lo = Math.min(n.hooks[0]!, -1);
  const hi = Math.max(n.hooks.at(-1)!, 1);
  let svg = `<line x1="0" y1="0" x2="0" y2="8"/><line class="bar" x1="${f(lo * u)}" y1="8" x2="${f(hi * u)}" y2="8"/>`;
  for (let i = lo; i <= hi; i++) svg += `<line class="tick" x1="${f(i * u)}" y1="6" x2="${f(i * u)}" y2="10"/>`;
  let box = { l: lo * u, r: hi * u, h: 8 };
  for (const k of kids) {
    const x = f(k.x * u);
    svg += `<line x1="${x}" y1="8" x2="${x}" y2="24"/><g transform="translate(${x} 24)">${k.b.svg}</g>`;
    box = { l: Math.min(box.l, x + k.b.l), r: Math.max(box.r, x + k.b.r), h: Math.max(box.h, 24 + k.b.h) };
  }
  return { svg, ...box };
}

function waySvg(way: string): string {
  const root = parseCanon(way);
  if (!root) return '';
  const b = draw(root);
  const w = b.r - b.l + 8;
  return `<svg viewBox="${f(b.l - 4)} -2 ${f(w)} ${f(b.h + 4)}" width="${f(w * 0.75)}" height="${f((b.h + 4) * 0.75)}"><title>${way}</title>${b.svg}</svg>`;
}

const kitText = (d: PackDay): string => `${d.kit.pieces.join(' ')} · ${d.kit.bars.map((h) => '[' + h.join(' ') + ']').join(' ')}`;
const cells = (xs: (string | number)[]): string => xs.map((x) => `<td>${x}</td>`).join('');
const html = `<!doctype html><meta charset="utf-8"><title>Thimble calibration</title>
<style>
body{font:13px/1.4 system-ui,sans-serif;margin:16px;background:#f6f3ec;color:#262420}
table{border-collapse:collapse}td,th{padding:4px 8px;border-bottom:1px solid #d9d3c6;text-align:left;vertical-align:top}
svg{margin:0 6px 4px 0;vertical-align:top}svg line{stroke:#5a554c;stroke-width:1}svg line.bar{stroke:#262420;stroke-width:2.5}
svg line.tick{stroke-width:.8}svg circle{fill:#e9dcc3;stroke:#262420}svg text{font-size:9px;text-anchor:middle;fill:#262420}
.ways{max-width:1100px}
</style>
<h1>Thimble calibration</h1>
<p>${pack.days.length} days, ${start} to ${a.to}; bands checked from ${bandsFrom}; generated ${new Date().toISOString()}.</p>
<table><tr><th>band</th><th>days</th><th>K min-med-max</th><th>share (median)</th><th>swap</th><th>top variety</th><th>tries</th><th>ms med/max</th><th>reseeded</th></tr>
${summary.map((s) => `<tr>${cells([s.band, s.days, s.K, s.share, s.swap, s.top, s.tries, s.ms, s.retries])}</tr>`).join('\n')}</table>
<h2>Days</h2>
<table><tr><th>#</th><th>date</th><th>band</th><th>kit</th><th>K</th><th>share</th><th>swap</th><th>top</th><th>tries</th><th>ms</th><th>ways</th></tr>
${rows
  .map(
    (r) =>
      `<tr>${cells([r.n, r.d.date, r.d.band, kitText(r.d), r.x.K, oneIn(r.x.share), r.x.swapAha ? 'yes' : '', r.x.topVariety, r.i?.tries ?? '', r.i?.ms ?? ''])}<td class="ways">${r.d.ways.map(waySvg).join('')}</td></tr>`,
  )
  .join('\n')}
</table>
`;
mkdirSync(dirname(a.report), { recursive: true });
writeFileSync(a.report, html);
console.log(`wrote ${a.report}`);
