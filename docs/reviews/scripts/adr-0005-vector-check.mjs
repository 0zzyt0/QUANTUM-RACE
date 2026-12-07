// Run: node docs/reviews/scripts/adr-0005-vector-check.mjs
// Written by claude from the ADR-0005 TEXT ONLY (no access to the Python generator),
// to check that the spec is unambiguous. Not production code; not the QR-005 engine.
// Independent re-implementation of ADR-0005 core (review only, from the ADR text).
import { createHash, createHmac } from 'node:crypto';
const sha = (b) => createHash('sha256').update(b).digest();
const CHASH = Buffer.from(
  '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  'hex',
);
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
const seedBytes = (n) => Buffer.from(BigInt(n).toString(16).padStart(64, '0'), 'hex');
function draw(drawId, weights, seedInt) {
  const S = seedBytes(seedInt);
  const rows = weights
    .map((w, i) => [`PILOT-${i + 1}`, BigInt(w)])
    .sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0])));
  const snap = Buffer.from(
    `QR-SNAPSHOT-V1\n${drawId}\n` + rows.map(([a, w]) => `${a}\t${w}\n`).join(''),
    'utf8',
  );
  const H = sha(snap);
  const R = Buffer.alloc(32, 0xa5);
  const r = 123456n;
  const N = rows.reduce((s, [, w]) => s + w, 0n);
  const M = 1n << 256n;
  const L = M - (M % N);
  for (let c = 0n; ; c++) {
    const block = createHmac('sha256', S)
      .update(
        Buffer.concat([
          Buffer.from('QR-DRAW-V1', 'ascii'),
          Buffer.from([0]),
          CHASH,
          u64(r),
          H,
          R,
          u64(c),
        ]),
      )
      .digest();
    const x = BigInt('0x' + block.toString('hex'));
    if (x >= L) continue;
    const index = x % N;
    let acc = 0n;
    let winner;
    for (const [a, w] of rows) {
      acc += w;
      if (index < acc) {
        winner = a;
        break;
      }
    }
    return {
      C: sha(S).toString('hex'),
      H: H.toString('hex'),
      block: block.toString('hex'),
      index: index.toString(),
      winner,
      counter: c.toString(),
    };
  }
}
const vectors = [
  [
    'vector-01',
    '1',
    1,
    'ec4916dd28fc4c10d78e287ca5d9cc51ee1ae73cbfde08c6b37324cbfaac8bc5',
    '9c0a6ae53f5466d00578cd70ee2c8281b6997662fbbd233718a04a3a5dffcd17',
    '7e268cb57ddc4a2020e443bc1ab7bf7cc70f26bfab97f7ee47b8094f68cafffb',
    '0',
    'PILOT-1',
  ],
  [
    'vector-02',
    '99,1',
    58,
    'e3f66227e36644d1e5cf34802868a8b22709e823709dea17469b066ae32f9221',
    '49bca2a971dbf67c9e656dcace89a4749708b31f56898e1d7aef7daec61a46f3',
    '904d5a9aaea281b77dce38849d00177fd2ca90b759504cb612a2cb92ce39768b',
    '99',
    'PILOT-2',
  ],
  [
    'vector-03',
    '1,1',
    3,
    'd9147961436944f43cd99d28b2bbddbf452ef872b30c8279e255e7daafc7f946',
    '102798c6e99cae0d3414668c7ad979edc2864b5f6828924ec75c6b540550ab0a',
    '1cf6613b177929c24c8d2a4568dbb6fbfdcb9e70a6f1aed8e170ec182cd85222',
    '0',
    'PILOT-1',
  ],
  [
    'vector-04',
    '1,3,6',
    6,
    'd1ec675902ef1633427ca360b290b0b3045a0d9058ddb5e648b4c3c3224c5c68',
    '7d59e000a2ebc800ca31f8171c47b582ab442de9faafbaaad47c65e71ea3d758',
    '836ff1e6639ac69dab4bdf34925041e9bdd2b4408eb4269d6308a4efe99da396',
    '4',
    'PILOT-3',
  ],
  [
    'vector-05',
    '4294967296,1',
    5,
    '96de8fc8c256fa1e1556d41af431cace7dca68707c78dd88c3acab8b17164c47',
    '4716b0d9210c95e93f997f5df0dfd3d0fad447a440eb92f2c7913e9e27ab5ad4',
    'e2d9fb6f9150918e5b7e0be5e00a3b881b0448b5b3acc52f346b23aa2387e7f3',
    '3133671045',
    'PILOT-1',
  ],
  [
    'vector-06',
    '1,4294967296',
    6,
    'd1ec675902ef1633427ca360b290b0b3045a0d9058ddb5e648b4c3c3224c5c68',
    'a945d5e8d6439e8ee400c2a3c2ace52baf04d281cd1d615eb1d3676fa5ab8fc9',
    'c7f7a987074d639988aa2080c5e0e2aebb55c9bf417839f88d7e1260f0042e98',
    '1697974450',
    'PILOT-2',
  ],
  [
    'vector-07',
    '2,2,2',
    7,
    '48428bdb7ddd829410d6bbb924fdeb3a3d7e88c2577bffae073b990c6f061d08',
    'dbbac8f0919f9aed84bf81a539f2da4e09a8d21efd70af52a0b00149a1cd704c',
    '95b5a7cfb0be1d1a5749d6667e89d1f96dd1224fbcf310213b38e1503c7439f4',
    '2',
    'PILOT-2',
  ],
  [
    'vector-08',
    '999,1',
    2311,
    '5d8b3530bcedbcf014eb9e969f5f112450cf6be46b7581bdd0119899c4d693fd',
    '84916523cc85027e2d766d8149fae68ee5dcad40b59e6f8b907d776b17a446b6',
    '12d9f485b0083027307aa7aa416e9d45c9a84e30a26098055a1db34e54a6f75f',
    '999',
    'PILOT-2',
  ],
  [
    'vector-09',
    '1,1,1,1',
    9,
    '887bf140ce0b6a497ed8db5c7498a45454f0b2bd644b0313f7a82acc084d0027',
    '5f4fc7eb1264bcdeb28936f188449c7fe34062bf2cafb9ec2ec227642e383e13',
    '43709fe1c187d58bc5b8e0af9a679f315248b2e58c881a24fabe81802ad8b453',
    '3',
    'PILOT-4',
  ],
  [
    'vector-10',
    '9223372036854775806,1',
    10,
    '81b04ae4944e1704a65bc3a57b6fc3b06a6b923e3c558d611f6a854b5539ec13',
    '4c584aab35caf83aa4ceb796471293cd13712f38acf6b519ce9173b6aed960af',
    '176dc30de8d5526eac2b527438e17a1ca3db3a803db16602b7f602bc1d9c4058',
    '7766415762053367878',
    'PILOT-1',
  ],
];
let fails = 0;
for (const [id, w, seed, C, H, B, idx, win] of vectors) {
  const r = draw(id, w.split(','), seed);
  const ok =
    r.C === C &&
    r.H === H &&
    r.block === B &&
    r.index === idx &&
    r.winner === win &&
    r.counter === '0';
  if (!ok) {
    fails++;
    console.log('MISMATCH', id, r);
  } else console.log('ok', id, r.index, r.winner);
}
// round rule
const G = 1692803367000n;
const round = (t) => (t - G) / 3000n + 2n;
console.log('round@G+120000 =', round(G + 120000n), ' round@G+119999 =', round(G + 119999n));
// injectable-block tests
const N = 3n,
  M = 1n << 256n,
  L = M - (M % N);
console.log(
  'N=3: L == M-1 ?',
  L === M - 1n,
  ' ff..ff rejected?',
  M - 1n >= L,
  ' ff..fe index',
  ((M - 2n) % N).toString(),
);
console.log(fails === 0 ? 'ALL VECTORS REPRODUCED' : `${fails} mismatches`);
