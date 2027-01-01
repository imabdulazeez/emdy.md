import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { decodePng, encodePng, PNG_FILTERS, resizeImage, type RgbaImage } from "./png";

function gradient(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < data.length; index++)
    data[index] = (index * 37 + (index >> 3)) & 0xff;
  return { width, height, data };
}

const read = (path: string) => new Uint8Array(readFileSync(resolve(process.cwd(), path)));

describe("encodePng and decodePng", () => {
  it.each(PNG_FILTERS)("round-trips an image written with filter %i", (filter) => {
    const image = gradient(7, 5);
    expect(decodePng(encodePng(image, filter))).toEqual(image);
  });

  it("round-trips an image with adaptive filters and writes a valid signature", () => {
    const image = gradient(16, 9);
    const bytes = encodePng(image);
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(decodePng(bytes)).toEqual(image);
  });

  it("encodes the same pixels to the same bytes", () => {
    expect(encodePng(gradient(8, 8))).toEqual(encodePng(gradient(8, 8)));
  });

  it("decodes the desktop RGBA icon", () => {
    const icon = decodePng(read("desktop/resources/icon.png"));
    expect([icon.width, icon.height]).toEqual([1024, 1024]);
    expect(icon.data[3]).toBe(0);
    expect(icon.data[(512 * 1024 + 512) * 4 + 3]).toBe(255);
  });

  it("decodes an RGB file as opaque RGBA", () => {
    const icon = decodePng(read("public/apple-touch-icon.png"));
    expect([icon.width, icon.height]).toEqual([180, 180]);
    expect(icon.data.length).toBe(180 * 180 * 4);
    for (let pixel = 3; pixel < icon.data.length; pixel += 4) expect(icon.data[pixel]).toBe(255);
  });

  it("rejects files it cannot read", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow(/Not a PNG/);
    expect(() => encodePng({ width: 2, height: 2, data: new Uint8Array(3) })).toThrow(/size/);
  });
});

describe("resizeImage", () => {
  it("averages the pixels each target pixel covers", () => {
    const data = Uint8Array.from([
      0, 0, 0, 255, 200, 100, 50, 255, 100, 50, 25, 255, 100, 50, 25, 255,
    ]);
    const result = resizeImage({ width: 2, height: 2, data }, 1, 1);
    expect([...result.data]).toEqual([100, 50, 25, 255]);
  });

  it("does not bleed the colour of transparent pixels", () => {
    const data = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 0]);
    const result = resizeImage({ width: 2, height: 1, data }, 1, 1);
    expect([...result.data]).toEqual([255, 0, 0, 128]);
  });

  it("covers fractional spans when the scale is not a whole number", () => {
    const data = new Uint8Array(3 * 4).fill(255);
    const result = resizeImage({ width: 3, height: 1, data }, 2, 1);
    expect([...result.data]).toEqual([255, 255, 255, 255, 255, 255, 255, 255]);
  });

  it("shrinks the desktop icon to a launcher size", () => {
    const icon = resizeImage(decodePng(read("desktop/resources/icon.png")), 192, 192);
    expect([icon.width, icon.height]).toEqual([192, 192]);
    expect(icon.data[3]).toBe(0);
    expect(icon.data[(96 * 192 + 96) * 4 + 3]).toBe(255);
  });
});
