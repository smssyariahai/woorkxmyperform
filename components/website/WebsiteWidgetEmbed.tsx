// Auto-inject live chat widget di situs terbit tenant (Inbox Fase 5):
// tenant mengaktifkan di Saluran -> widget tampil di /o/<slug> tanpa
// edit kode. Hanya untuk tenant DB (legacy tidak punya tabel widget);
// widget mati / showOnWebsiteSite mati = tidak render apa pun.
// Script dimuat async dari origin yang sama; endpoint publik tetap
// menegakkan allowlist Origin (<slug>.woork.id) di server.
import { resolveOfficeClient } from '@/lib/office-lookup';
import { masterPrisma } from '@/lib/tenant/master';

export async function WebsiteWidgetEmbed({ subdomain }: { subdomain: string }) {
  try {
    const resolved = await resolveOfficeClient(subdomain);
    if (!resolved) return null;
    const client: any = resolved.client;
    if (typeof client?.websiteWidgetSettings?.findUnique !== 'function') return null;
    const row = await client.websiteWidgetSettings.findUnique({
      where: { organizationId: resolved.orgId },
      select: { enabled: true, showOnWebsiteSite: true },
    });
    if (!row?.enabled || row.showOnWebsiteSite === false) return null;
    // data-site = companySlug master (kunci resolusi endpoint publik);
    // subdomain situs bisa berbeda. Org tenant id == Tenant.id.
    const tenant = await masterPrisma.tenant
      .findUnique({ where: { id: resolved.orgId }, select: { companySlug: true } })
      .catch(() => null);
    const slug = (tenant?.companySlug || subdomain).toLowerCase();
    // eslint-disable-next-line @next/next/no-sync-scripts
    return <script async src="/api/public/widget/embed.js" data-site={slug} />;
  } catch {
    return null;
  }
}
