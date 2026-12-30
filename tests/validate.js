#!/usr/bin/env node
/* فحص مستقل لأكواد QR اللي التطبيق بيولّدها.
   مبدأ الفحص: مش بنسأل المكتبة «إيه اللي كتبته؟» — بنقرا المصفوفة اللي طلعت،
   بنفكّ الـformat info، بنعكس الـmask، بنقرا الـcodewords بالزجزاج، بنفكّ
   التشابك بين البلوكات، وبنطلّع البايتات ونقارنها بالمحتوى الأصلي.
   وبنثبت إن الفاحص نفسه بيعرف يقول «لأ»: بنخرّب وحدة ونشوفه بيفشل. */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

/* ---------- تحميل المكتبة كما هي ---------- */
const ctx = { module: { exports: {} }, exports: {}, console };
ctx.global = ctx;
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'vendor', 'qrcode.js'), 'utf8'), ctx);
const qrcode = ctx.module.exports || ctx.qrcode;
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

/* ---------- جداول QR القياسية (الإصدارات ١–٤) ---------- */
const ECC_BITS = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };
/* [عدد البلوكات, بيانات لكل بلوك, تصحيح لكل بلوك] */
const BLOCKS = {
  1: { L: [1, 19, 7], M: [1, 16, 10], Q: [1, 13, 13], H: [1, 9, 17] },
  2: { L: [1, 34, 10], M: [1, 28, 16], Q: [1, 22, 22], H: [1, 16, 28] },
  3: { L: [1, 55, 15], M: [1, 44, 26], Q: [2, 17, 18], H: [2, 13, 22] },
  4: { L: [1, 80, 20], M: [2, 32, 18], Q: [2, 24, 26], H: [4, 9, 16] }
};
const ALIGN = { 1: [], 2: [18], 3: [22], 4: [26] };

/* ---------- أدوات ---------- */
function makeQR(payload, ecc) {
  const q = qrcode(0, ecc);
  q.addData(payload, 'Byte');
  q.make();
  const n = q.getModuleCount();
  const m = [];
  for (let r = 0; r < n; r++) {
    const row = [];
    for (let c = 0; c < n; c++) row.push(q.isDark(r, c) ? 1 : 0);
    m.push(row);
  }
  return { matrix: m, size: n, version: (n - 17) / 4 };
}

function bitLength(v) {
  let n = 0;
  while (v) { n++; v >>>= 1; }
  return n;
}

function formatBits(eclBits, mask) {
  const data = (eclBits << 3) | mask;
  let d = data << 10;
  while (bitLength(d) - 1 >= 10) d ^= 0x537 << (bitLength(d) - 11);
  return (((data << 10) | d) ^ 0x5412) & 0x7fff;
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: throw new Error('mask ' + mask);
  }
}

function functionMap(size, version) {
  const f = [];
  for (let r = 0; r < size; r++) f.push(new Array(size).fill(false));
  const mark = (r0, c0, r1, c1) => {
    for (let r = Math.max(0, r0); r <= Math.min(size - 1, r1); r++)
      for (let c = Math.max(0, c0); c <= Math.min(size - 1, c1); c++) f[r][c] = true;
  };
  mark(0, 0, 8, 8);                 /* دليل + فاصل + فورمات شمال غرب */
  mark(0, size - 8, 8, size - 1);   /* شمال شرق */
  mark(size - 8, 0, size - 1, 8);   /* جنوب غرب + الفورمات التانى + المربع الغامق */
  mark(6, 0, 6, size - 1);          /* توقيت أفقى */
  mark(0, 6, size - 1, 6);          /* توقيت رأسى */
  for (const a of ALIGN[version] || []) mark(a - 2, a - 2, a + 2, a + 2);
  return f;
}

function readFormat(matrix, size) {
  /* الفورمات ١٥ بت، أول بت (الأعلى) عند (8,0) لحد (0,8) — نسخة ١ */
  const P1 = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
              [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  /* نسخة ٢: ٧ بت تحت الشمال غرب في العمود ٨، و٨ بت على يمين الشمال شرق في الصف ٨ */
  const P2 = [];
  for (let i = 0; i < 7; i++) P2.push([size - 1 - i, 8]);
  for (let i = 0; i < 8; i++) P2.push([8, size - 8 + i]);
  const toInt = (pos) => pos.reduce((acc, p) => (acc << 1) | matrix[p[0]][p[1]], 0);
  return { copy1: toInt(P1), copy2: toInt(P2) };
}

/* ---------- الفاحص المستقل ---------- */
function decode(qr) {
  const { matrix, size, version } = qr;
  if (version < 1 || version > 4) return { skip: 'الإصدار ' + version + ' خارج نطاق الفاحص (١–٤)' };

  /* ١) الفورمات: لازم يكون BCH صالح ومطابق للتلات نسخ */
  const fmt = readFormat(matrix, size);
  const raw = fmt.copy1 ^ 0x5412;
  const eclBits = (raw >> 13) & 0b11;
  const mask = (raw >> 10) & 0b111;
  const eclName = Object.keys(ECC_BITS).find((k) => ECC_BITS[k] === eclBits);
  const expect = formatBits(eclBits, mask);
  if (fmt.copy1 !== expect) return { error: 'الفورمات (نسخة ١) مش BCH صالح' };
  if (fmt.copy2 !== expect) return { error: 'الفورمات (نسخة ٢) مش مطابق للنسخة ١' };

  /* ٢) عكس الـmask وقراءة الـcodewords بالزجزاج */
  const fn = functionMap(size, version);
  const bits = [];
  let col = size - 1;
  let up = true;
  while (col > 0) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const row = up ? size - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (c < 0 || fn[row][c]) continue;
        bits.push(matrix[row][c] ^ (maskBit(mask, row, c) ? 1 : 0));
      }
    }
    up = !up;
    col -= 2;
  }
  const cw = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    cw.push(b);
  }

  /* ٣) فك التشابك بين البلوكات (كل البلوكات بنفس الطول في ١–٤) */
  const spec = BLOCKS[version][eclName];
  const [nBlocks, dataPerBlock] = spec;
  const totalData = nBlocks * dataPerBlock;
  if (cw.length < totalData) return { error: 'codewords أقل من المطلوب' };
  const data = [];
  for (let b = 0; b < nBlocks; b++) {
    for (let i = 0; i < dataPerBlock; i++) data.push(cw[i * nBlocks + b]);
  }

  /* ٤) قراءة المقاطع: بايت واحد بوضع Byte (0100) */
  const stream = [];
  for (const byte of data) for (let j = 7; j >= 0; j--) stream.push(byte >> j & 1);
  let p = 0;
  const take = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | (stream[p++] || 0);
    return v;
  };
  const mode = take(4);
  if (mode !== 0b0100) return { error: 'الوضع مش Byte (' + mode.toString(2) + ')' };
  const len = take(version < 10 ? 8 : 16);
  if (len > dataPerBlock * nBlocks) return { error: 'طول المقطع أطول من البيانات' };
  const bytes = [];
  for (let i = 0; i < len; i++) bytes.push(take(8));

  /* ٥) الباقي: مُنهي (٤ أصفار) أو حشو قياسي (EC 11 بالتناوب) */
  const termBits = Math.min(4, stream.length - p);
  let termOK = true;
  for (let i = 0; i < termBits; i++) if (stream[p + i]) termOK = false;
  p += termBits;
  const pad = [];
  while (p + 8 <= stream.length) {
    let b = 0;
    for (let i = 0; i < 8; i++) b = (b << 1) | stream[p++];
    pad.push(b);
  }
  const padOK = termOK && pad.every((b, i) => b === (i % 2 === 0 ? 0xec : 0x11));

  return {
    version, ecl: eclName, mask, text: Buffer.from(bytes).toString('utf8'), padOK
  };
}

/* ---------- فحوص تركيبية ---------- */
function structural(qr) {
  const { matrix, size, version } = qr;
  const errs = [];
  if (size !== version * 4 + 17) errs.push('حجم مش مطابق للإصدار');

  const finder = (r0, c0) => {
    const pat = [
      [1, 1, 1, 1, 1, 1, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 0, 1, 1, 1, 0, 1],
      [1, 0, 1, 1, 1, 0, 1],
      [1, 0, 1, 1, 1, 0, 1],
      [1, 0, 0, 0, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1]
    ];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++)
      if (matrix[r0 + r][c0 + c] !== pat[r][c]) { errs.push('دليل مش سليم عند ' + r0 + ',' + c0); return; }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  for (let c = 8; c < size - 8; c++) {
    if (matrix[6][c] !== (c % 2 === 0 ? 1 : 0)) { errs.push('توقيت أفقى عند ' + c); break; }
  }
  for (let r = 8; r < size - 8; r++) {
    if (matrix[r][6] !== (r % 2 === 0 ? 1 : 0)) { errs.push('توقيت رأسى عند ' + r); break; }
  }
  if (matrix[size - 8][8] !== 1) errs.push('المربع الغامق مش غامق');

  return errs;
}

/* ---------- التشغيل ---------- */
const CASES = [
  { name: 'رابط', payload: 'https://nxeg.github.io/qr-ar/' },
  { name: 'عربي', payload: 'مرحبا بالعالم' },
  { name: 'مختلط', payload: 'طلب ١٢٣ — https://example.com/x' },
  { name: 'واي فاي', payload: 'WIFI:T:WPA;S:شبكة البيت;P:pass123;;' },
  { name: 'vCard', payload: 'BEGIN:VCARD\nVERSION:3.0\nN:أحمد\nTEL;TYPE=CELL:+201551039439\nEND:VCARD' },
  { name: 'طويل', payload: 'ا'.repeat(40) + ' https://example.com/' + 'b'.repeat(30) }
];

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label) {
  if (cond) { pass++; } else { fail++; fails.push(label); console.log('FAIL — ' + label); }
}

console.log('=== فحص أكواد QR: ' + CASES.length + ' حالة × ٤ مستويات تصحيح ===\n');

for (const c of CASES) {
  for (const ecc of ['L', 'M', 'Q', 'H']) {
    const tag = c.name + '/' + ecc;
    let qr;
    try { qr = makeQR(c.payload, ecc); }
    catch (e) { ok(false, tag + ' — المكتبة رمت خطأ: ' + e.message); continue; }

    const sErr = structural(qr);
    ok(sErr.length === 0, tag + ' — تركيب: ' + sErr.join(' · '));

    const dec = decode(qr);
    if (dec.skip) { console.log('— ' + tag + ': ' + dec.skip); continue; }
    ok(!dec.error, tag + ' — فك: ' + (dec.error || ''));
    if (!dec.error) {
      ok(dec.text === c.payload, tag + ' — المحتوى المفكوك مش مطابق (طلع: ' + JSON.stringify(dec.text.slice(0, 40)) + ')');
      ok(dec.ecl === ecc, tag + ' — مستوى التصحيح المفكوك ' + dec.ecl + ' مش ' + ecc);
      ok(dec.padOK, tag + ' — حشو غير قياسي');
      console.log('✓ ' + tag + ' → إصدار ' + dec.version + ' · قناع ' + dec.mask + ' · ' + Buffer.byteLength(c.payload, 'utf8') + ' بايت');
    }
  }
}

/* ---------- إثبات إن الفاحص بيعرف يقول «لأ» ---------- */
console.log('\n=== فحوص سلبية (لازم تفشل) ===\n');

/* (١) خرّب وحدة بيانات → لازم المحتوى ما يطابقش */
{
  const qr = makeQR('https://example.com/check', 'M');
  const fn = functionMap(qr.size, qr.version);
  let flipped = false;
  for (let r = qr.size - 1; r >= 0 && !flipped; r--) {
    for (let c = qr.size - 1; c >= 0 && !flipped; c--) {
      if (!fn[r][c]) { qr.matrix[r][c] ^= 1; flipped = true; }
    }
  }
  const dec = decode(qr);
  const caught = !!dec.error || dec.text !== 'https://example.com/check';
  ok(caught, 'فاحص سلبي: وحدة مقلوبة مااتكشفتش');
  console.log('✓ الوحدة المقلوبة اتكشفت: ' + (dec.error || 'المحتوى بقى مختلف'));
}

/* (٢) مستوى تصحيح غلط في الفورمات → لازم الفورمات يقع */
{
  const qr = makeQR('test', 'H');
  /* نقلب بت الفورمات رقم ١٣ (أعلى بت في ecl) في النسختين */
  qr.matrix[8][1] ^= 1;
  const dec = decode(qr);
  ok(!!dec.error, 'فاحص سلبي: فورمات تالف مااتكشفش');
  console.log('✓ الفورمات التالف اتكشف: ' + (dec.error || 'لأ'));
}

/* (٣) محتوى أطول من اللازم → المكتبة لازم ترفض */
{
  let threw = false;
  try { makeQR('x'.repeat(3000), 'H'); } catch (e) { threw = true; }
  ok(threw, 'فاحص سلبي: محتوى ٣٠٠٠ حرف اتقبل');
  console.log('✓ المحتوى الطويل اترفض: ' + threw);
}

/* (٤) العربي لازم يتخزن UTF-8 مش حرف/حرف بايت واحد */
{
  const qr = makeQR('مرحبا', 'L');
  const dec = decode(qr);
  ok(!dec.error && dec.text === 'مرحبا', 'العربي مااتفكّش صح');
  console.log('✓ العربي UTF-8: ' + (dec.error || dec.text));
}

console.log('\n' + (fail === 0 ? 'ALL PASS' : 'FAILED') + ' — نجح ' + pass + ' · فشل ' + fail);
if (fail) { console.log('الحالات الفاشلة: ' + fails.slice(0, 12).join(' | ')); process.exit(1); }
