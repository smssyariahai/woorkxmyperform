'use client';

// API & Webhook CRM (Fase 5): kelola kunci API + webhook keluar +
// log pengiriman/akses + dokumentasi ringkas. Plaintext kunci/secret
// hanya tampil sekali di modal setelah dibuat/dirotasi.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Badge, Card, CardTitle } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Input, Field } from '@/components/ui/input';
import { Skeleton, ErrorState, EmptyState } from '@/components/ui/states';
import { Modal, ConfirmDialog } from '@/components/ui/modal';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Plus, Trash2, RefreshCw, Power, Send, Copy, Pencil } from 'lucide-react';
import {
  CRM_API_SCOPES,
  CRM_API_SCOPE_LABELS,
  CRM_WEBHOOK_EVENTS,
  CRM_WEBHOOK_EVENT_LABELS,
  PUBLIC_API_LIMITS,
  WEBHOOK_LIMITS,
} from '@/lib/crm/public-api-meta';

interface ApiKeyRow {
  id: string; name: string; keyPrefix: string; scopes: string[];
  expiresAt: string | null; revokedAt: string | null;
  lastUsedAt: string | null; createdAt: string;
}
interface WebhookRow {
  id: string; name: string; url: string; events: string[];
  secretPrefix: string; isActive: boolean; failureCount: number;
  disabledAt: string | null; createdAt: string;
}
interface DeliveryRow {
  id: string; subscriptionName: string; eventType: string; status: string;
  attempts: number; lastStatusCode: number | null; lastError: string | null;
  createdAt: string;
}
interface AccessRow {
  id: string; method: string; path: string; status: number;
  scope: string | null; createdAt: string;
}

const DELIVERY_TONE: Record<string, 'green' | 'amber' | 'red' | 'gray'> = {
  SUCCESS: 'green', PENDING: 'gray', FAILED: 'amber', DEAD: 'red',
};

function fmtDate(v: string | null): string {
  if (!v) return '-';
  return new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function CrmApiClient() {
  const [tab, setTab] = useState<'keys' | 'webhooks' | 'docs'>('keys');
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [accessLog, setAccessLog] = useState<AccessRow[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [keyForm, setKeyForm] = useState<{ name: string; scopes: string[]; expiresAt: string } | null>(null);
  const [webhookForm, setWebhookForm] = useState<{ id?: string; name: string; url: string; events: string[] } | null>(null);
  const [secretOnce, setSecretOnce] = useState<{ title: string; value: string } | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null);
  const [deletingHook, setDeletingHook] = useState<WebhookRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [k, w, d] = await Promise.all([
        fetch('/api/crm/api-keys').then((x) => x.json()),
        fetch('/api/crm/webhooks').then((x) => x.json()).catch(() => ({})),
        fetch('/api/crm/webhooks/deliveries').then((x) => x.json()).catch(() => ({})),
      ]);
      if (!k.success) throw new Error(k.message);
      setKeys(k.data.keys);
      setAccessLog(k.data.accessLog ?? []);
      if (w.success) setWebhooks(w.data.subscriptions);
      if (d.success) setDeliveries(d.data.deliveries);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat API & webhook CRM.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function call(url: string, init: RequestInit): Promise<any> {
    setBusy(true);
    try {
      const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
      const j = await r.json().catch(() => ({}));
      if (!j.success) { toast.error(j.message || 'Permintaan gagal.'); return null; }
      return j.data;
    } finally {
      setBusy(false);
    }
  }

  async function createKey() {
    if (!keyForm) return;
    const data = await call('/api/crm/api-keys', {
      method: 'POST',
      body: JSON.stringify({
        name: keyForm.name,
        scopes: keyForm.scopes,
        ...(keyForm.expiresAt ? { expiresAt: new Date(keyForm.expiresAt).toISOString() } : {}),
      }),
    });
    if (data) {
      setKeyForm(null);
      setSecretOnce({ title: 'Kunci API baru — simpan sekarang', value: data.apiKey });
      load();
    }
  }

  async function rotateKey(row: ApiKeyRow) {
    const data = await call(`/api/crm/api-keys/${row.id}/rotate`, { method: 'POST' });
    if (data) {
      setSecretOnce({ title: 'Kunci API hasil rotasi — simpan sekarang', value: data.apiKey });
      load();
    }
  }

  async function revokeKey() {
    if (!revoking) return;
    const data = await call(`/api/crm/api-keys/${revoking.id}`, { method: 'DELETE' });
    if (data) { toast.success('Kunci API dicabut.'); setRevoking(null); load(); }
  }

  async function saveWebhook() {
    if (!webhookForm) return;
    const body = JSON.stringify({ name: webhookForm.name, url: webhookForm.url, events: webhookForm.events });
    const data = webhookForm.id
      ? await call(`/api/crm/webhooks/${webhookForm.id}`, { method: 'PUT', body })
      : await call('/api/crm/webhooks', { method: 'POST', body });
    if (data) {
      setWebhookForm(null);
      if (data.secret) setSecretOnce({ title: 'Secret webhook — simpan sekarang', value: data.secret });
      else toast.success('Webhook disimpan.');
      load();
    }
  }

  async function toggleWebhook(row: WebhookRow) {
    const data = await call(`/api/crm/webhooks/${row.id}`, {
      method: 'PUT',
      body: JSON.stringify({ isActive: !row.isActive }),
    });
    if (data) load();
  }

  async function rotateSecret(row: WebhookRow) {
    const data = await call(`/api/crm/webhooks/${row.id}`, {
      method: 'PUT',
      body: JSON.stringify({ rotateSecret: true }),
    });
    if (data?.secret) {
      setSecretOnce({ title: 'Secret webhook baru — simpan sekarang', value: data.secret });
      load();
    }
  }

  async function testWebhook(row: WebhookRow) {
    const data = await call(`/api/crm/webhooks/${row.id}/test`, { method: 'POST' });
    if (data) {
      toast.success(data.status === 'SUCCESS' ? 'Webhook uji terkirim.' : `Webhook uji: ${data.status}. Lihat log pengiriman.`);
      load();
    }
  }

  async function deleteWebhook() {
    if (!deletingHook) return;
    const data = await call(`/api/crm/webhooks/${deletingHook.id}`, { method: 'DELETE' });
    if (data) { toast.success('Webhook dihapus.'); setDeletingHook(null); load(); }
  }

  const toggleIn = (list: string[], value: string) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold text-ink">API &amp; Webhook CRM</h1>
        <div className="flex gap-2">
          <Link href="/crm" className="btn-secondary">CRM</Link>
          <Link href="/crm/otomasi" className="btn-secondary">Otomasi</Link>
        </div>
      </div>

      <div className="flex gap-2">
        {([['keys', 'Kunci API'], ['webhooks', 'Webhook'], ['docs', 'Dokumentasi']] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={tab === key ? 'btn-primary' : 'btn-secondary'}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <Skeleton className="h-48 w-full" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : tab === 'keys' ? (
        <>
          <div className="flex justify-end">
            <Button onClick={() => setKeyForm({ name: '', scopes: ['customers:read'], expiresAt: '' })}>
              <Plus className="h-4 w-4" /> Buat Kunci API
            </Button>
          </div>
          {keys.length === 0 ? (
            <EmptyState
              title="Belum ada kunci API"
              description="Buat kunci untuk menghubungkan aplikasi lain ke data pelanggan, lead, dan deal kantor ini. Tanpa kunci, API tidak bisa diakses sama sekali."
            />
          ) : (
            <div className="table-wrap">
              <table className="table table-cards">
                <thead>
                  <tr>
                    <th className="w-11 !px-3 !text-center !normal-case">No</th>
                    <th>Nama</th><th>Awalan Kunci</th><th>Izin</th><th>Terakhir Dipakai</th>
                    <th>Kedaluwarsa</th><th>Status</th>
                    <th className="w-11" aria-label="Aksi baris" />
                  </tr>
                </thead>
                <tbody>
                  {keys.map((row, i) => {
                    const expired = row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now();
                    return (
                      <tr key={row.id}>
                        <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                        <td data-label="Nama" className="font-medium text-ink">{row.name}</td>
                        <td data-label="Awalan Kunci" className="font-mono text-xs text-muted">{row.keyPrefix}…</td>
                        <td data-label="Izin" className="text-muted">{row.scopes.map((s) => CRM_API_SCOPE_LABELS[s as keyof typeof CRM_API_SCOPE_LABELS] ?? s).join(', ')}</td>
                        <td data-label="Terakhir Dipakai" className="text-muted">{fmtDate(row.lastUsedAt)}</td>
                        <td data-label="Kedaluwarsa" className="text-muted">{fmtDate(row.expiresAt)}</td>
                        <td data-label="Status">
                          <Badge tone={row.revokedAt ? 'red' : expired ? 'amber' : 'green'}>
                            {row.revokedAt ? 'Dicabut' : expired ? 'Kedaluwarsa' : 'Aktif'}
                          </Badge>
                        </td>
                        <td data-label="Aksi">
                          <ActionMenu
                            items={[
                              { label: 'Rotasi kunci', icon: RefreshCw, disabled: !!row.revokedAt, onClick: () => rotateKey(row) },
                              { divider: true },
                              { label: 'Cabut kunci', icon: Trash2, danger: true, disabled: !!row.revokedAt, onClick: () => setRevoking(row) },
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {accessLog.length > 0 && (
            <Card>
              <CardTitle>Log Akses API Terakhir</CardTitle>
              <div className="table-wrap mt-3">
                <table className="table table-cards">
                  <thead>
                    <tr>
                      <th className="w-11 !px-3 !text-center !normal-case">No</th>
                      <th>Waktu</th><th>Metode</th><th>Path</th><th>Izin</th><th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accessLog.slice(0, 20).map((row, i) => (
                      <tr key={row.id}>
                        <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                        <td data-label="Waktu" className="text-muted">{fmtDate(row.createdAt)}</td>
                        <td data-label="Metode">{row.method}</td>
                        <td data-label="Path" className="font-mono text-xs">{row.path}</td>
                        <td data-label="Izin" className="text-muted">{row.scope ?? '-'}</td>
                        <td data-label="Status"><Badge tone={row.status < 300 ? 'green' : row.status < 500 ? 'amber' : 'red'}>{row.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      ) : tab === 'webhooks' ? (
        <>
          <div className="flex justify-end">
            <Button onClick={() => setWebhookForm({ name: '', url: '', events: ['customer.created'] })}>
              <Plus className="h-4 w-4" /> Buat Webhook
            </Button>
          </div>
          {webhooks.length === 0 ? (
            <EmptyState
              title="Belum ada webhook"
              description="Webhook mengirim peristiwa CRM (pelanggan/lead/deal dibuat, diubah, pindah tahap) ke URL HTTPS aplikasi Anda dengan tanda tangan HMAC."
            />
          ) : (
            <div className="table-wrap">
              <table className="table table-cards">
                <thead>
                  <tr>
                    <th className="w-11 !px-3 !text-center !normal-case">No</th>
                    <th>Nama</th><th>URL</th><th>Peristiwa</th><th>Gagal Beruntun</th><th>Status</th>
                    <th className="w-11" aria-label="Aksi baris" />
                  </tr>
                </thead>
                <tbody>
                  {webhooks.map((row, i) => (
                    <tr key={row.id}>
                      <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                      <td data-label="Nama" className="font-medium text-ink">{row.name}</td>
                      <td data-label="URL" className="max-w-[260px] truncate font-mono text-xs text-muted">{row.url}</td>
                      <td data-label="Peristiwa" className="text-muted">{row.events.map((e) => CRM_WEBHOOK_EVENT_LABELS[e as keyof typeof CRM_WEBHOOK_EVENT_LABELS] ?? e).join(', ')}</td>
                      <td data-label="Gagal Beruntun" className="text-muted">{row.failureCount}</td>
                      <td data-label="Status"><Badge tone={row.isActive ? 'green' : 'gray'}>{row.isActive ? 'Aktif' : 'Nonaktif'}</Badge></td>
                      <td data-label="Aksi">
                        <ActionMenu
                          items={[
                            { label: 'Kirim uji', icon: Send, onClick: () => testWebhook(row) },
                            { label: 'Ubah', icon: Pencil, onClick: () => setWebhookForm({ id: row.id, name: row.name, url: row.url, events: row.events }) },
                            { label: row.isActive ? 'Nonaktifkan' : 'Aktifkan', icon: Power, onClick: () => toggleWebhook(row) },
                            { label: 'Rotasi secret', icon: RefreshCw, onClick: () => rotateSecret(row) },
                            { divider: true },
                            { label: 'Hapus', icon: Trash2, danger: true, onClick: () => setDeletingHook(row) },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {deliveries.length > 0 && (
            <Card>
              <CardTitle>Log Pengiriman Terakhir</CardTitle>
              <div className="table-wrap mt-3">
                <table className="table table-cards">
                  <thead>
                    <tr>
                      <th className="w-11 !px-3 !text-center !normal-case">No</th>
                      <th>Waktu</th><th>Webhook</th><th>Peristiwa</th><th>Percobaan</th><th>Status</th><th>Keterangan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.slice(0, 20).map((row, i) => (
                      <tr key={row.id}>
                        <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                        <td data-label="Waktu" className="text-muted">{fmtDate(row.createdAt)}</td>
                        <td data-label="Webhook">{row.subscriptionName}</td>
                        <td data-label="Peristiwa" className="font-mono text-xs">{row.eventType}</td>
                        <td data-label="Percobaan" className="text-muted">{row.attempts}</td>
                        <td data-label="Status"><Badge tone={DELIVERY_TONE[row.status] ?? 'gray'}>{row.status}</Badge></td>
                        <td data-label="Keterangan" className="text-muted">{row.lastError ?? (row.lastStatusCode ? `HTTP ${row.lastStatusCode}` : '-')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      ) : (
        <Card>
          <CardTitle>Dokumentasi API Publik CRM v1</CardTitle>
          <div className="mt-3 space-y-4 text-sm text-ink">
            <p>
              Autentikasi: header <code className="font-mono text-xs">Authorization: Bearer &lt;kunci API&gt;</code>.
              Kunci menentukan kantor dan izinnya; tidak ada parameter tenant. Respons berbentuk{' '}
              <code className="font-mono text-xs">{'{ success, data }'}</code> atau{' '}
              <code className="font-mono text-xs">{'{ success: false, message, code }'}</code>.
            </p>
            <div className="table-wrap">
              <table className="table table-cards">
                <thead>
                  <tr><th className="w-11 !px-3 !text-center !normal-case">No</th><th>Endpoint</th><th>Izin</th><th>Keterangan</th></tr>
                </thead>
                <tbody>
                  {[
                    ['GET /api/public/v1/customers', 'customers:read', 'Daftar pelanggan; filter q, stage, owner_id, source, updated_since; page & per_page (maks 100)'],
                    ['POST /api/public/v1/customers', 'customers:write', 'Buat pelanggan; duplikat telepon/email = 409 kecuali confirmDuplicate=true'],
                    ['GET /api/public/v1/customers/:id', 'customers:read', 'Detail pelanggan + label + field custom'],
                    ['PATCH /api/public/v1/customers/:id', 'customers:write', 'Ubah parsial; ganti stage menggerakkan lead (satu pipeline)'],
                    ['GET /api/public/v1/leads', 'leads:read', 'Daftar lead + stage; filter stage_id, owner_id, customer_id'],
                    ['POST /api/public/v1/leads', 'leads:write', 'Buat lead dari customerId'],
                    ['GET /api/public/v1/leads/:id', 'leads:read', 'Detail lead'],
                    ['PATCH /api/public/v1/leads/:id', 'leads:write', 'Ubah parsial / pindah stageId'],
                    ['GET /api/public/v1/deals', 'deals:read', 'Daftar deal + stage; filter status, stage_id, owner_id, customer_id'],
                    ['POST /api/public/v1/deals', 'deals:write', 'Buat deal (customerId, title, value, stageId, status)'],
                    ['GET /api/public/v1/deals/:id', 'deals:read', 'Detail deal'],
                    ['PATCH /api/public/v1/deals/:id', 'deals:write', 'Ubah parsial / pindah stage / status OPEN-WON-LOST'],
                  ].map(([endpoint, scope, desc], i) => (
                    <tr key={endpoint}>
                      <td data-label="No" className="!px-3 text-center text-muted">{i + 1}</td>
                      <td data-label="Endpoint" className="font-mono text-xs">{endpoint}</td>
                      <td data-label="Izin" className="font-mono text-xs">{scope}</td>
                      <td data-label="Keterangan" className="text-muted">{desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Batas: {PUBLIC_API_LIMITS.perKeyPerMinute} permintaan/menit per kunci baca,{' '}
              {PUBLIC_API_LIMITS.writePerKeyPerMinute}/menit tulis, body maks {PUBLIC_API_LIMITS.maxBodyBytes / 1024} KB,
              per_page maks {PUBLIC_API_LIMITS.maxPageSize}. POST mendukung header{' '}
              <code className="font-mono text-xs">Idempotency-Key</code> (retry aman 24 jam). Tidak ada endpoint hapus/ekspor massal.
            </p>
            <p>
              Webhook: POST JSON <code className="font-mono text-xs">{'{ id, type, createdAt, data }'}</code> ke URL HTTPS
              (port 443, domain publik) dengan header <code className="font-mono text-xs">X-Woork-Signature: t=&lt;unix&gt;,v1=&lt;hmac-sha256 hex&gt;</code>{' '}
              atas teks <code className="font-mono text-xs">&quot;&lt;t&gt;.&lt;body mentah&gt;&quot;</code> memakai secret webhook.
              Tolak bila selisih waktu &gt; 5 menit. Pengiriman diulang maks {WEBHOOK_LIMITS.maxAttempts} kali dengan jeda
              menaik; redirect tidak diikuti; webhook dinonaktifkan setelah {WEBHOOK_LIMITS.disableAfterDead} pengiriman gagal total beruntun.
            </p>
            <pre className="overflow-x-auto rounded-card bg-canvas p-3 font-mono text-xs">{`curl -H "Authorization: Bearer <kunci API>" \\
  "https://<domain-woork>/api/public/v1/customers?per_page=25"

curl -X POST -H "Authorization: Bearer <kunci API>" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-12345" \\
  -d '{"name":"Budi","phone":"081234567890","source":"Website"}' \\
  "https://<domain-woork>/api/public/v1/customers"`}</pre>
          </div>
        </Card>
      )}

      <Modal open={!!keyForm} onClose={() => setKeyForm(null)} title="Buat Kunci API">
        {keyForm && (
          <div className="space-y-4">
            <Field label="Nama kunci">
              <Input value={keyForm.name} onChange={(e) => setKeyForm({ ...keyForm, name: e.target.value })} placeholder="mis. Website perusahaan" />
            </Field>
            <Field label="Izin (scope)">
              <div className="grid grid-cols-2 gap-2">
                {CRM_API_SCOPES.map((scope) => (
                  <label key={scope} className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={keyForm.scopes.includes(scope)}
                      onChange={() => setKeyForm({ ...keyForm, scopes: toggleIn(keyForm.scopes, scope) })}
                    />
                    {CRM_API_SCOPE_LABELS[scope]}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Kedaluwarsa (opsional)">
              <Input type="date" value={keyForm.expiresAt} onChange={(e) => setKeyForm({ ...keyForm, expiresAt: e.target.value })} />
            </Field>
            <p className="text-xs text-muted">Kunci hanya ditampilkan sekali setelah dibuat. Beri izin seminimal mungkin.</p>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setKeyForm(null)}>Batal</button>
              <Button disabled={busy || !keyForm.name.trim() || keyForm.scopes.length === 0} onClick={createKey}>Buat Kunci</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!webhookForm} onClose={() => setWebhookForm(null)} title={webhookForm?.id ? 'Ubah Webhook' : 'Buat Webhook'}>
        {webhookForm && (
          <div className="space-y-4">
            <Field label="Nama webhook">
              <Input value={webhookForm.name} onChange={(e) => setWebhookForm({ ...webhookForm, name: e.target.value })} placeholder="mis. Sinkronisasi ERP" />
            </Field>
            <Field label="URL penerima (HTTPS, domain publik, port 443)">
              <Input value={webhookForm.url} onChange={(e) => setWebhookForm({ ...webhookForm, url: e.target.value })} placeholder="https://contoh.com/webhook/woork" />
            </Field>
            <Field label="Peristiwa">
              <div className="grid grid-cols-2 gap-2">
                {CRM_WEBHOOK_EVENTS.map((event) => (
                  <label key={event} className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={webhookForm.events.includes(event)}
                      onChange={() => setWebhookForm({ ...webhookForm, events: toggleIn(webhookForm.events, event) })}
                    />
                    {CRM_WEBHOOK_EVENT_LABELS[event]}
                  </label>
                ))}
              </div>
            </Field>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setWebhookForm(null)}>Batal</button>
              <Button disabled={busy || !webhookForm.name.trim() || !webhookForm.url.trim() || webhookForm.events.length === 0} onClick={saveWebhook}>
                Simpan Webhook
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!secretOnce} onClose={() => setSecretOnce(null)} title={secretOnce?.title ?? ''}>
        {secretOnce && (
          <div className="space-y-4">
            <p className="text-sm text-ink">
              Salin dan simpan di tempat aman sekarang. Nilai ini <strong>tidak akan ditampilkan lagi</strong> dan
              tidak bisa diambil kembali dari WOORK.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all rounded-card bg-canvas p-3 font-mono text-xs">{secretOnce.value}</code>
              <button
                className="btn-secondary"
                onClick={() => { navigator.clipboard?.writeText(secretOnce.value); toast.success('Disalin.'); }}
              >
                <Copy className="h-4 w-4" /> Salin
              </button>
            </div>
            <div className="flex justify-end">
              <Button onClick={() => setSecretOnce(null)}>Sudah Disimpan</Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title="Cabut kunci API?"
        message={revoking ? `Kunci "${revoking.name}" (${revoking.keyPrefix}…) langsung tidak berlaku. Aplikasi yang memakainya akan ditolak.` : ''}
        confirmLabel="Cabut Kunci"
        onConfirm={revokeKey}
      />
      <ConfirmDialog
        open={!!deletingHook}
        onClose={() => setDeletingHook(null)}
        title="Hapus webhook?"
        message={deletingHook ? `Webhook "${deletingHook.name}" dan log pengirimannya akan dihapus.` : ''}
        confirmLabel="Hapus Webhook"
        onConfirm={deleteWebhook}
      />
    </div>
  );
}
