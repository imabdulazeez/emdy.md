import { crc32, deflateSync, inflateSync } from "node:zlib";

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export const PNG_FILTERS = [0, 1, 2, 3, 4] as const;
export type PngFilter = (typeof PNG_FILTERS)[number];

const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS: Readonly<Record<number, number>> = { 2: 3, 6: 4 };

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

function predictor(filter: number, left: number, up: number, upLeft: number): number {
  switch (filter) {
    case 0:
      return 0;
    case 1:
      return left;
    case 2:
      return up;
    case 3:
      return (left + up) >> 1;
    case 4:
      return paeth(left, up, upLeft);
    default:
      throw new Error(`Unknown PNG filter ${filter}`);
  }
}

export function decodePng(bytes: Uint8Array): RgbaImage {
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((byte, index) => bytes[index] !== byte))
    throw new Error("Not a PNG file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compressed: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let channels = 0;
  for (let offset = SIGNATURE.length; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const body = offset + 8;
    if (type === "IHDR") {
      width = view.getUint32(body);
      height = view.getUint32(body + 4);
      const [depth, colorType, , , interlace] = bytes.subarray(body + 8, body + 13);
      channels = CHANNELS[colorType] ?? 0;
      if (depth !== 8 || channels === 0 || interlace !== 0)
        throw new Error("Only 8-bit, non-interlaced RGB or RGBA PNG files are supported");
    } else if (type === "IDAT") compressed.push(bytes.subarray(body, body + length));
    else if (type === "IEND") break;
    offset = body + length + 4;
  }
  if (channels === 0) throw new Error("The PNG file has no header");
  const raw = inflateSync(Buffer.concat(compressed));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error("The PNG image data is truncated");
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[row + x - channels] : 0;
      const up = y > 0 ? pixels[row - stride + x] : 0;
      const upLeft = x >= channels && y > 0 ? pixels[row - stride + x - channels] : 0;
      pixels[row + x] = (raw[line + x] + predictor(filter, left, up, upLeft)) & 0xff;
    }
  }
  if (channels === 4) return { width, height, data: pixels };
  const data = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    data.set(pixels.subarray(pixel * 3, pixel * 3 + 3), pixel * 4);
    data[pixel * 4 + 3] = 255;
  }
  return { width, height, data };
}

function filterRow(image: RgbaImage, y: number, filter: PngFilter): Uint8Array {
  const stride = image.width * 4;
  const row = y * stride;
  const out = new Uint8Array(stride + 1);
  out[0] = filter;
  for (let x = 0; x < stride; x++) {
    const left = x >= 4 ? image.data[row + x - 4] : 0;
    const up = y > 0 ? image.data[row - stride + x] : 0;
    const upLeft = x >= 4 && y > 0 ? image.data[row - stride + x - 4] : 0;
    out[x + 1] = (image.data[row + x] - predictor(filter, left, up, upLeft)) & 0xff;
  }
  return out;
}

function cost(row: Uint8Array): number {
  let total = 0;
  for (let index = 1; index < row.length; index++)
    total += row[index] < 128 ? row[index] : 256 - row[index];
  return total;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let index = 0; index < 4; index++) out[4 + index] = type.charCodeAt(index);
  out.set(body, 8);
  view.setUint32(body.length + 8, crc32(out.subarray(4, body.length + 8)));
  return out;
}

export function encodePng(image: RgbaImage, filter?: PngFilter): Uint8Array {
  if (image.data.length !== image.width * image.height * 4)
    throw new Error("The image data does not match its size");
  const rows: Uint8Array[] = [];
  for (let y = 0; y < image.height; y++) {
    const candidates = (filter === undefined ? PNG_FILTERS : [filter]).map((type) =>
      filterRow(image, y, type),
    );
    rows.push(candidates.reduce((best, row) => (cost(row) < cost(best) ? row : best)));
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

function spans(source: number, target: number): { start: number; weights: number[] }[] {
  const scale = source / target;
  return Array.from({ length: target }, (_, index) => {
    const from = index * scale;
    const to = from + scale;
    const start = Math.floor(from);
    const weights: number[] = [];
    for (let at = start; at < Math.min(source, Math.ceil(to)); at++)
      weights.push((Math.min(to, at + 1) - Math.max(from, at)) / scale);
    return { start, weights };
  });
}

export function resizeImage(image: RgbaImage, width: number, height: number): RgbaImage {
  const premultiplied = new Float64Array(image.width * image.height * 4);
  for (let pixel = 0; pixel < image.width * image.height; pixel++) {
    const alpha = image.data[pixel * 4 + 3] / 255;
    for (let channel = 0; channel < 3; channel++)
      premultiplied[pixel * 4 + channel] = image.data[pixel * 4 + channel] * alpha;
    premultiplied[pixel * 4 + 3] = image.data[pixel * 4 + 3];
  }
  const across = spans(image.width, width);
  const down = spans(image.height, height);
  const wide = new Float64Array(width * image.height * 4);
  for (let y = 0; y < image.height; y++)
    across.forEach(({ start, weights }, x) => {
      weights.forEach((weight, offset) => {
        const from = (y * image.width + start + offset) * 4;
        for (let channel = 0; channel < 4; channel++)
          wide[(y * width + x) * 4 + channel] += premultiplied[from + channel] * weight;
      });
    });
  const data = new Uint8Array(width * height * 4);
  down.forEach(({ start, weights }, y) => {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0, 0];
      weights.forEach((weight, offset) => {
        const from = ((start + offset) * width + x) * 4;
        for (let channel = 0; channel < 4; channel++) sum[channel] += wide[from + channel] * weight;
      });
      const target = (y * width + x) * 4;
      const alpha = sum[3];
      for (let channel = 0; channel < 3; channel++)
        data[target + channel] = alpha > 0 ? Math.round((sum[channel] / alpha) * 255) : 0;
      data[target + 3] = Math.round(alpha);
    }
  });
  return { width, height, data };
}
