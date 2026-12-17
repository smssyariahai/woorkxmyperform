import { readFile } from 'fs/promises';
import path from 'path';
import sharp from 'sharp';

/**
 * Ikon PWA/TWA digenerate dari public/logo.png (crop maskot mata "oo"
 * di tengah logo) di atas latar navy brand #0F2A4A. Sengaja berupa
 * route, bukan file PNG statis, supaya tidak ada aset biner baru yang
 * harus disalin manual ke server produksi.
 */
const ICONS: Record<string, { size: number; padRatio: number }> = {
  'icon-192.png': { size: 192, padRatio: 0.08 },
  'icon-512.png': { size: 512, padRatio: 0.08 },
  // Maskable: padding lebih besar agar masuk safe zone Android.
  'maskable-512.png': { size: 512, padRatio: 0.22 },
};

const cache = new Map<string, Buffer>();

export async function GET(
  _req: Request,
  { params }: { params: { file: string } },
) {
  const spec = ICONS[params.file];
  if (!spec) return new Response('Not found', { status: 404 });

  let png = cache.get(params.file);
  if (!png) {
    const logo = await readFile(path.join(process.cwd(), 'public', 'logo.png'));
    // Logo 2081x509; maskot mata "oo" di x≈590..1099.
    const mascot = await sharp(logo)
      .extract({ left: 590, top: 0, width: 509, height: 509 })
      .png()
      .toBuffer();
    const inner = Math.round(spec.size * (1 - spec.padRatio));
    const resized = await sharp(mascot).resize(inner, inner).png().toBuffer();
    const offset = Math.round((spec.size - inner) / 2);
    png = await sharp({
      create: {
        width: spec.size,
        height: spec.size,
        channels: 4,
        background: { r: 15, g: 42, b: 74, alpha: 1 },
      },
    })
      .composite([{ input: resized, left: offset, top: offset }])
      .png()
      .toBuffer();
    cache.set(params.file, png);
  }

  return new Response(new Uint8Array(png), {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
