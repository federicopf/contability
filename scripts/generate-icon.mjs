import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const size = 1024;
const green = [30, 91, 75, 255];
const gold = [213, 170, 94, 255];
const white = [255, 255, 255, 255];

function canvas(color = [0, 0, 0, 0]) {
  const data = Buffer.alloc(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = color[3];
  }
  return data;
}

function blend(data, x, y, color, alpha) {
  if (alpha <= 0) return;
  const i = (y * size + x) * 4;
  const a = alpha * color[3] / 255;
  const oldA = data[i + 3] / 255;
  const outA = a + oldA * (1 - a);
  if (outA === 0) return;
  for (let c = 0; c < 3; c++) data[i + c] = Math.round((color[c] * a + data[i + c] * oldA * (1 - a)) / outA);
  data[i + 3] = Math.round(outA * 255);
}

function roundedRect(data, x, y, width, height, radius, color) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  for (let py = Math.max(0, Math.floor(y - 1)); py < Math.min(size, Math.ceil(y + height + 1)); py++) {
    for (let px = Math.max(0, Math.floor(x - 1)); px < Math.min(size, Math.ceil(x + width + 1)); px++) {
      const qx = Math.abs(px + 0.5 - cx) - (width / 2 - radius);
      const qy = Math.abs(py + 0.5 - cy) - (height / 2 - radius);
      const distance = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
      blend(data, px, py, color, Math.max(0, Math.min(1, 0.5 - distance)));
    }
  }
}

function circle(data, cx, cy, radius, color) {
  for (let y = Math.max(0, Math.floor(cy - radius - 1)); y < Math.min(size, Math.ceil(cy + radius + 1)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius - 1)); x < Math.min(size, Math.ceil(cx + radius + 1)); x++) {
      const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - radius;
      blend(data, x, y, color, Math.max(0, Math.min(1, 0.5 - distance)));
    }
  }
}

function ledger(data, monochrome = false) {
  roundedRect(data, 285, 226, 454, 572, 72, white);
  const ink = monochrome ? [0, 0, 0, 0] : green;
  for (const y of [360, 461, 562]) {
    circle(data, 371, y + 15, 16, monochrome ? white : gold);
    if (!monochrome) roundedRect(data, 424, y, 229, 30, 15, ink);
  }
  if (!monochrome) roundedRect(data, 352, 679, 302, 30, 15, gold);
}

const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type, data) {
  const name = Buffer.from(type);
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([name, data])) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, name, data, checksum]);
}

function png(data, width = size, height = size) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const icon = canvas(green);
ledger(icon);
writeFileSync('assets/icon.png', png(icon));

const foreground = canvas();
ledger(foreground);
writeFileSync('assets/android-icon-foreground.png', png(foreground));
writeFileSync('assets/android-icon-background.png', png(canvas(green)));

const mono = canvas();
ledger(mono, true);
writeFileSync('assets/android-icon-monochrome.png', png(mono));

const faviconSize = 64;
const favicon = Buffer.alloc(faviconSize * faviconSize * 4);
for (let y = 0; y < faviconSize; y++) for (let x = 0; x < faviconSize; x++) {
  for (let c = 0; c < 4; c++) {
    let total = 0;
    for (let dy = 0; dy < 16; dy++) for (let dx = 0; dx < 16; dx++) {
      total += icon[((y * 16 + dy) * size + x * 16 + dx) * 4 + c];
    }
    favicon[(y * faviconSize + x) * 4 + c] = Math.round(total / 256);
  }
}
writeFileSync('assets/favicon.png', png(favicon, faviconSize, faviconSize));
