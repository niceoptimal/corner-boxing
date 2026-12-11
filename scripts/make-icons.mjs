// Generates the app icons (PNG + SVG) with no dependencies.
// Motif: three ring ropes meeting at a corner post.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const BG = [11, 11, 13], AC = [255, 212, 0];
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function inside(x, y) {
  // x,y in [0,1]
  const post = Math.hypot(x - 0.24, y - 0.24) < 0.1;
  if (post) return true;
  for (let i = 0; i < 3; i++) {
    const o = 0.22 + i * 0.17, t = 0.07;
    // horizontal rope (top) and vertical rope (left) starting at the post
    if (y > o - t / 2 && y < o + t / 2 && x > o - t / 2 && x < 0.86) return true;
    if (x > o - t / 2 && x < o + t / 2 && y > o - t / 2 && y < 0.86) return true;
  }
  return false;
}
function png(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const ss = 3;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++)
        if (inside((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size)) hit++;
      const a = hit / (ss * ss);
      const o = y * (size * 3 + 1) + 1 + x * 3;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(BG[c] * (1 - a) + AC[c] * a);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
writeFileSync('public/icons/icon-192.png', png(192));
writeFileSync('public/icons/icon-512.png', png(512));
writeFileSync('public/icons/apple-touch-icon.png', png(180));
const ropes = [0, 1, 2].map((i) => {
  const o = (0.22 + i * 0.17) * 100;
  return `<rect x="${o - 3.5}" y="${o - 3.5}" width="${89.5 - o}" height="7" fill="#FFD400"/><rect x="${o - 3.5}" y="${o - 3.5}" width="7" height="${89.5 - o}" fill="#FFD400"/>`;
}).join('');
writeFileSync('public/icons/icon.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#0b0b0d"/>${ropes}<circle cx="24" cy="24" r="10" fill="#FFD400"/></svg>`);
console.log('icons written');
