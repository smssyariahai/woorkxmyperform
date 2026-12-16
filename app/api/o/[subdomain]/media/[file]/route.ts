// Website Builder 2.0 (Fase 1, Langkah 6) — serve file media publik.
//
// GET /api/o/[subdomain]/media/[file] — publik, tanpa auth. File harus
// tercatat di WebsiteMedia milik org yang dipetakan dari subdomain;
// nama file hanya basename (cegah traversal).
import { uploadImageHeaders } from '@/lib/file-serve';
import { readFile } from 'fs/promises';
import { extname } from 'path';
import { existsSync } from 'fs';
import { resolveOfficeClient } from '@/lib/office-lookup';
import { websiteMediaFilePath } from '@/lib/website/media';

export const dynamic = 'force-dynamic';

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

export async function GET(
  _: Request,
  { params }: { params: { subdomain: string; file: string } },
) {
  const resolved = await resolveOfficeClient(params.subdomain);
  if (!resolved) return new Response('Not found', { status: 404 });
  const safe = params.file.split('/').pop()!.split('\\').pop()!;
  if (!safe || safe.includes('..')) return new Response('Not found', { status: 404 });
  const row = await resolved.client.websiteMedia.findFirst({
    where: { organizationId: resolved.orgId, filePath: { endsWith: `/${safe}` } },
  });
  if (!row) return new Response('Not found', { status: 404 });
  const full = websiteMediaFilePath(row.filePath as string);
  if (!full || !existsSync(full)) return new Response('Not found', { status: 404 });
  const buf = await readFile(full);
  const ext = extname(safe).toLowerCase();
  return new Response(buf, {
    headers: {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=3600',
      // K-2: SVG lama/media disajikan CSP sandbox + nosniff.
      ...uploadImageHeaders(ext),
    },
  });
}
