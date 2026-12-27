import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const size = 1024;
const pixels = Buffer.alloc(size * size * 4);
const radius = 220;
const center = 512;

for (let y = 0; y < size; y += 1) {
  for (let x = 0; x < size; x += 1) {
    const offset = (y * size + x) * 4;
    const dx = Math.max(40 + radius - x, 0, x - (size - 40 - radius));
    const dy = Math.max(40 + radius - y, 0, y - (size - 40 - radius));
    const outside = Math.hypot(dx, dy) > radius;
    if (outside || x < 40 || x >= size - 40 || y < 40 || y >= size - 40) continue;
    const gradient = (x + y) / (size * 2);
    let red = Math.round(126 - gradient * 49);
    let green = Math.round(113 - gradient * 57);
    let blue = Math.round(244 - gradient * 16);
    const shaft = x >= 457 && x <= 567 && y >= 232 && y <= 570;
    const arrowWidth = (y - 500) * .88;
    const arrow = y >= 500 && y <= 748 && Math.abs(x - center) <= Math.min(218, arrowWidth);
    const speedLine = ((y >= 350 && y <= 382) || (y >= 428 && y <= 460))
      && ((x >= 250 && x <= 390) || (x >= 634 && x <= 774));
    if (shaft || arrow) {
      red = 255; green = 255; blue = 255;
    } else if (speedLine) {
      red = 209; green = 204; blue = 255;
    }
    pixels[offset] = red;
    pixels[offset + 1] = green;
    pixels[offset + 2] = blue;
    pixels[offset + 3] = 255;
  }
}

const rows = Buffer.alloc((size * 4 + 1) * size);
for (let y = 0; y < size; y += 1) {
  const start = y * (size * 4 + 1);
  rows[start] = 0;
  pixels.copy(rows, start + 1, y * size * 4, (y + 1) * size * 4);
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header()),
  chunk('IDAT', deflateSync(rows, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src-tauri/icons/app.png');
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, png);
console.log(`已生成 ${output}`);

function header() {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(size, 0);
  data.writeUInt32BE(size, 4);
  data[8] = 8;
  data[9] = 6;
  return data;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, checksum]);
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
