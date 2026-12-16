// lib/mailer.ts — pengirim email WOORK (SMTP, nodemailer).
// Prinsip (mengikuti mailer.ts backup + lib/esign/notify.ts):
// - Bila SMTP belum dikonfigurasi, fungsi-fungsi ini TIDAK melempar —
//   mengembalikan { ok: false, reason: 'not_configured' }.
// - Kegagalan kirim tidak pernah menggagalkan alur pemanggil (publish
//   pengumuman tetap sukses; status email dicatat di Announcement).
// Konfigurasi SMTP dibaca dari Pengaturan Sistem (DB) didahulukan, lalu env
// SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM sebagai cadangan.
// TIDAK ada kredensial di file ini — user mengisi nilai sebenarnya di
// /admin/pengaturan (Pengaturan Sistem).

import nodemailer from 'nodemailer';
import { getSystemSettings } from './system-settings';

export type MailSendResult =
  | { ok: true }
  | { ok: false; reason: 'not_configured' | 'send_failed'; error?: string };

/** Batas penerima email per publish (dipertahankan dari backup send-email). */
export const MAX_EMAIL_RECIPIENTS = 100;

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
}

/** Baca konfigurasi SMTP: Pengaturan Sistem (DB) didahulukan, lalu env. */
export async function getSmtpConfig(): Promise<SmtpConfig | null> {
  let s: Record<string, string> = {};
  try {
    s = await getSystemSettings();
  } catch {
    /* DB tidak terjangkau — pakai env saja */
  }
  const host = s['smtp.host'] || process.env.SMTP_HOST || '';
  const user = s['smtp.user'] || process.env.SMTP_USER || '';
  const pass = s['smtp.pass'] || process.env.SMTP_PASS || '';
  if (!host || !user || !pass) return null;
  const port = Number(s['smtp.port'] || process.env.SMTP_PORT || 587) || 587;
  return {
    host,
    port,
    user,
    pass,
    from: s['smtp.from'] || process.env.SMTP_FROM || user,
  };
}

/** true bila SMTP terkonfigurasi (Pengaturan Sistem atau env). */
export async function isSmtpConfigured(): Promise<boolean> {
  return (await getSmtpConfig()) !== null;
}

/** true bila SMTP_HOST + SMTP_USER + SMTP_PASS terisi di env (kompat lama). */
export function isMailConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
  );
}

let transporter: nodemailer.Transporter | null = null;
let transporterFingerprint = '';

async function getSmtpTransporter(): Promise<nodemailer.Transporter | null> {
  const cfg = await getSmtpConfig();
  if (!cfg) return null;
  const fingerprint = JSON.stringify(cfg);
  if (transporter && transporterFingerprint === fingerprint) return transporter;
  transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465, // true hanya untuk port 465 (SMTPS)
    auth: { user: cfg.user, pass: cfg.pass },
  });
  transporterFingerprint = fingerprint;
  return transporter;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Bangun subjek + html + text dari template pengumuman (murni, bisa diuji tanpa SMTP). */
export function buildAnnouncementEmail(opts: {
  name?: string;
  title: string;
  summary: string;
  link: string;
}): { subject: string; html: string; text: string } {
  const subject = `[WOORK] ${opts.title}`;
  const greeting = opts.name ? `Halo ${escapeHtml(opts.name)},` : 'Halo,';
  const summaryHtml = escapeHtml(opts.summary || '').replace(/\n/g, '<br>');
  const summaryText = opts.summary || '';
  const link = escapeHtml(opts.link);
  const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${escapeHtml(
    subject
  )}</title></head><body style="margin:0;padding:24px 0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px 24px;">
<p style="margin:0 0 12px;font-size:15px;">${greeting}</p>
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.4;color:#111827;">${escapeHtml(
    opts.title
  )}</h1>
${summaryHtml ? `<p style="margin:0 0 20px;font-size:15px;line-height:1.7;color:#374151;">${summaryHtml}</p>` : ''}
<p style="margin:0 0 8px;"><a href="${link}" style="display:inline-block;background:#007AFD;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;">Baca selengkapnya</a></p>
<p style="margin:16px 0 0;font-size:13px;color:#6b7280;">Atau buka tautan ini: <a href="${link}" style="color:#007AFD;">${link}</a></p>
</div>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;color:#9ca3af;text-align:center;">Email ini dikirim otomatis oleh WOORK. Alamat ini hanya untuk mengirim dan tidak menerima balasan.</p>
</body></html>`;
  const text = `${opts.name ? `Halo ${opts.name},` : 'Halo,'}\n\n${opts.title}\n\n${summaryText}\n\nBaca selengkapnya: ${opts.link}\n\n—\nEmail ini dikirim otomatis oleh WOORK. Alamat ini hanya untuk mengirim dan tidak menerima balasan.`;
  return { subject, html, text };
}

/** Kirim satu email pengumuman. TIDAK PERNAH melempar. */
export async function sendAnnouncementEmail(opts: {
  to: string;
  name?: string;
  title: string;
  summary: string;
  link: string;
}): Promise<MailSendResult> {
  const cfg = await getSmtpConfig();
  const transport = cfg ? await getSmtpTransporter() : null;
  if (!transport || !cfg) return { ok: false, reason: 'not_configured' };
  const { subject, html, text } = buildAnnouncementEmail(opts);
  const from = cfg.from;
  try {
    await transport.sendMail({ from, to: opts.to, subject, html, text });
    return { ok: true };
  } catch (e: any) {
    const message = e?.message ? String(e.message) : 'Gagal mengirim email.';
    console.error('[mailer] sendAnnouncementEmail gagal:', message);
    return { ok: false, reason: 'send_failed', error: message };
  }
}

/* ------------------------------------------------------------------ */
/* Email invoice (§9.5)                                                */
/* ------------------------------------------------------------------ */

export interface InvoiceEmailBank {
  bankName: string;
  accountNumber: string;
  accountHolderName?: string;
}

export interface InvoiceEmailOpts {
  to: string;
  /** Bayar-dulu (2026-12-03): salinan ke PIC pendaftaran bila alamatnya
   *  berbeda dari penerima utama (OWNER/admin). */
  cc?: string;
  companyName: string;
  invoiceNumber: string;
  periodStart: Date;
  periodEnd: Date;
  billingCycle: string; // MONTHLY | YEARLY
  baseAmount: number; // harga dasar SETELAH kredit dipakai
  creditApplied?: number;
  ppnAmount: number;
  uniqueCode: number;
  validUntil: Date;
  banks: InvoiceEmailBank[];
  link: string; // tautan ke halaman tagihan tenant
}

const rp = (n: number) => `Rp${Math.round(n).toLocaleString('id-ID')}`;

function formatTanggalWIB(d: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

function formatTanggalJamWIB(d: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/** Bangun subjek + html + text email invoice (murni, bisa diuji tanpa SMTP). */
export function buildInvoiceEmail(opts: InvoiceEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const total = opts.baseAmount + opts.ppnAmount + opts.uniqueCode;
  const cycleLabel =
    opts.billingCycle === 'YEARLY' ? 'Tahunan' : 'Bulanan';
  const subject = `[WOORK] Tagihan ${opts.invoiceNumber} — ${opts.companyName} — ${rp(total)}`;
  const banksHtml =
    opts.banks.length > 0
      ? opts.banks
          .map(
            (b) =>
              `<tr><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;">${escapeHtml(b.bankName)}</td><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:600;">${escapeHtml(b.accountNumber)}${b.accountHolderName ? `<br><span style="font-weight:400;color:#6b7280;font-size:13px;">a.n. ${escapeHtml(b.accountHolderName)}</span>` : ''}</td></tr>`
          )
          .join('')
      : `<tr><td colspan="2" style="padding:8px 0;color:#6b7280;">Rekening tujuan belum diatur oleh Administrator Pusat — silakan hubungi kami untuk nomor rekening pembayaran.</td></tr>`;
  const banksText =
    opts.banks.length > 0
      ? opts.banks
          .map(
            (b) =>
              `- ${b.bankName}: ${b.accountNumber}${b.accountHolderName ? ` (a.n. ${b.accountHolderName})` : ''}`
          )
          .join('\n')
      : '- Rekening tujuan belum diatur oleh Administrator Pusat — silakan hubungi kami.';
  const creditRow =
    opts.creditApplied && opts.creditApplied > 0
      ? `<tr><td style="padding:6px 0;color:#374151;">Saldo kredit dipakai</td><td style="padding:6px 0;text-align:right;color:#059669;">− ${rp(opts.creditApplied)}</td></tr>`
      : '';
  const creditText =
    opts.creditApplied && opts.creditApplied > 0
      ? `\nSaldo kredit dipakai: − ${rp(opts.creditApplied)}`
      : '';
  const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:24px 0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px 24px;">
<p style="margin:0 0 12px;font-size:15px;">Halo ${escapeHtml(opts.companyName)},</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">Tagihan langganan WOORK Anda sudah terbit. Mohon lakukan pembayaran sebelum batas waktu di bawah ini agar langganan tetap aktif.</p>
<table style="width:100%;border-collapse:collapse;font-size:15px;margin:12px 0;">
<tr><td style="padding:6px 0;color:#6b7280;">Nomor tagihan</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escapeHtml(opts.invoiceNumber)}</td></tr>
<tr><td style="padding:6px 0;color:#6b7280;">Periode</td><td style="padding:6px 0;text-align:right;">${formatTanggalWIB(opts.periodStart)} – ${formatTanggalWIB(opts.periodEnd)} (${cycleLabel})</td></tr>
<tr><td style="padding:6px 0;color:#6b7280;">Harga dasar</td><td style="padding:6px 0;text-align:right;">${rp(opts.baseAmount)}</td></tr>${creditRow}
<tr><td style="padding:6px 0;color:#6b7280;">PPN 11%</td><td style="padding:6px 0;text-align:right;">${rp(opts.ppnAmount)}</td></tr>
<tr><td style="padding:6px 0;color:#6b7280;">Kode unik</td><td style="padding:6px 0;text-align:right;">${opts.uniqueCode}</td></tr>
<tr><td style="padding:10px 0;border-top:2px solid #111827;font-weight:700;">Total yang harus ditransfer</td><td style="padding:10px 0;border-top:2px solid #111827;text-align:right;font-weight:700;font-size:17px;">${rp(total)}</td></tr>
</table>
<p style="margin:0 0 8px;font-size:15px;"><strong>Batas waktu pembayaran: ${formatTanggalJamWIB(opts.validUntil)} WIB.</strong> Transfer total persis di atas (termasuk kode unik) ke salah satu rekening berikut:</p>
<table style="width:100%;border-collapse:collapse;font-size:15px;margin:8px 0 16px;">${banksHtml}</table>
<p style="margin:0 0 8px;"><a href="${escapeHtml(opts.link)}" style="display:inline-block;background:#007AFD;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;">Lihat Tagihan</a></p>
<p style="margin:16px 0 0;font-size:13px;color:#6b7280;">Tidak perlu mengirim bukti transfer — sistem mencocokkan pembayaran Anda secara otomatis berdasarkan total persis. Bila ada kendala, balas email ini atau hubungi Administrator Pusat.</p>
</div>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;color:#9ca3af;text-align:center;">Email ini dikirim otomatis oleh WOORK. Alamat ini hanya untuk mengirim dan tidak menerima balasan.</p>
</body></html>`;
  const text = `Halo ${opts.companyName},\n\nTagihan langganan WOORK Anda sudah terbit. Mohon lakukan pembayaran sebelum batas waktu di bawah ini agar langganan tetap aktif.\n\nNomor tagihan: ${opts.invoiceNumber}\nPeriode: ${formatTanggalWIB(opts.periodStart)} – ${formatTanggalWIB(opts.periodEnd)} (${cycleLabel})\nHarga dasar: ${rp(opts.baseAmount)}${creditText}\nPPN 11%: ${rp(opts.ppnAmount)}\nKode unik: ${opts.uniqueCode}\nTotal yang harus ditransfer: ${rp(total)}\n\nBatas waktu pembayaran: ${formatTanggalJamWIB(opts.validUntil)} WIB.\nTransfer total persis di atas (termasuk kode unik) ke salah satu rekening berikut:\n${banksText}\n\nLihat tagihan: ${opts.link}\n\nTidak perlu mengirim bukti transfer — sistem mencocokkan pembayaran Anda secara otomatis berdasarkan total persis.\n\n—\nEmail ini dikirim otomatis oleh WOORK.`;
  return { subject, html, text };
}

/** Kirim satu email invoice. TIDAK PERNAH melempar. */
export async function sendInvoiceEmail(
  opts: InvoiceEmailOpts
): Promise<MailSendResult & { messageId?: string; response?: string }> {
  const cfg = await getSmtpConfig();
  const transport = cfg ? await getSmtpTransporter() : null;
  if (!transport || !cfg) return { ok: false, reason: 'not_configured' };
  const { subject, html, text } = buildInvoiceEmail(opts);
  try {
    const info = await transport.sendMail({
      from: cfg.from,
      to: opts.to,
      ...(opts.cc ? { cc: opts.cc } : {}),
      subject,
      html,
      text,
    });
    return {
      ok: true,
      messageId: (info as any)?.messageId,
      // Respons mentah server SMTP (mis. Ethereal: "250 Accepted ... MSGID=...")
      // — dipakai untuk tautan pratinjau / debugging pengiriman.
      response: (info as any)?.response,
    };
  } catch (e: any) {
    const message = e?.message ? String(e.message) : 'Gagal mengirim email.';
    console.error('[mailer] sendInvoiceEmail gagal:', message);
    return { ok: false, reason: 'send_failed', error: message };
  }
}

/** Kirim email uji ke alamat admin (untuk memeriksa pengaturan SMTP). TIDAK PERNAH melempar. */
export async function sendTestEmail(to: string): Promise<MailSendResult> {
  const cfg = await getSmtpConfig();
  const transport = cfg ? await getSmtpTransporter() : null;
  if (!transport || !cfg) return { ok: false, reason: 'not_configured' };
  try {
    await transport.sendMail({
      from: cfg.from,
      to,
      subject: '[WOORK] Email uji SMTP',
      html: `<p>Halo,</p><p>Ini email uji dari WOORK. Pengaturan SMTP Anda berfungsi — email invoice dan pengumuman akan dikirim lewat server ini.</p><p>— WOORK</p>`,
      text: 'Halo,\n\nIni email uji dari WOORK. Pengaturan SMTP Anda berfungsi — email invoice dan pengumuman akan dikirim lewat server ini.\n\n— WOORK',
    });
    return { ok: true };
  } catch (e: any) {
    const message = e?.message ? String(e.message) : 'Gagal mengirim email.';
    console.error('[mailer] sendTestEmail gagal:', message);
    return { ok: false, reason: 'send_failed', error: message };
  }
}

/* ------------------------------------------------------------------ */
/* Email keputusan pendaftaran Jalur B (ke PIC pendaftar)              */
/* ------------------------------------------------------------------ */

/**
 * Pengirim generik untuk email keputusan pendaftaran. TIDAK PERNAH
 * melempar — bila SMTP belum dikonfigurasi atau kirim gagal, kembalikan
 * { ok: false } supaya keputusan Master tetap tersimpan (pola yang sama
 * seperti pengumuman & invoice: kegagalan email tidak menggagalkan alur).
 */
async function sendSimpleEmail(
  to: string,
  subject: string,
  html: string,
  text: string,
): Promise<MailSendResult & { messageId?: string }> {
  const cfg = await getSmtpConfig();
  const transport = cfg ? await getSmtpTransporter() : null;
  if (!transport || !cfg) return { ok: false, reason: 'not_configured' };
  try {
    const info = await transport.sendMail({ from: cfg.from, to, subject, html, text });
    return { ok: true, messageId: (info as any)?.messageId };
  } catch (e: any) {
    const message = e?.message ? String(e.message) : 'Gagal mengirim email.';
    console.error('[mailer] sendSimpleEmail gagal:', message);
    return { ok: false, reason: 'send_failed', error: message };
  }
}

/** Cangkang HTML yang sama untuk ketiga email keputusan pendaftaran. */
function registrationEmailShell(opts: {
  subject: string;
  greetingName?: string;
  title: string;
  htmlBody: string;
  textBody: string;
  button?: { label: string; url: string };
}): { subject: string; html: string; text: string } {
  const greeting = opts.greetingName ? `Halo ${escapeHtml(opts.greetingName)},` : 'Halo,';
  const buttonHtml = opts.button
    ? `<p style="margin:0 0 8px;"><a href="${escapeHtml(opts.button.url)}" style="display:inline-block;background:#007AFD;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;">${escapeHtml(opts.button.label)}</a></p><p style="margin:16px 0 0;font-size:13px;color:#6b7280;">Atau buka tautan ini: <a href="${escapeHtml(opts.button.url)}" style="color:#007AFD;">${escapeHtml(opts.button.url)}</a></p>`
    : '';
  const buttonText = opts.button ? `\n\n${opts.button.label}: ${opts.button.url}` : '';
  const html = `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${escapeHtml(opts.subject)}</title></head><body style="margin:0;padding:24px 0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px 24px;">
<p style="margin:0 0 12px;font-size:15px;">${greeting}</p>
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.4;color:#111827;">${escapeHtml(opts.title)}</h1>
${opts.htmlBody}
${buttonHtml}
</div>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;color:#9ca3af;text-align:center;">Email ini dikirim otomatis oleh WOORK. Alamat ini hanya untuk mengirim dan tidak menerima balasan.</p>
</body></html>`;
  const text = `${opts.greetingName ? `Halo ${opts.greetingName},` : 'Halo,'}\n\n${opts.title}\n\n${opts.textBody}${buttonText}\n\n—\nEmail ini dikirim otomatis oleh WOORK. Alamat ini hanya untuk mengirim dan tidak menerima balasan.`;
  return { subject: opts.subject, html, text };
}

export interface RegistrationApprovedEmailOpts {
  to: string;
  picName: string;
  companyName: string;
  adminEmail: string;
  officeUrl: string;
  loginUrl: string;
  forgotPasswordUrl: string;
  statusUrl: string;
  passwordReady: boolean;
  startChoice: string;
  trialEndsAt?: Date | null;
  /** Bayar-dulu (2026-12-03): rincian invoice pertama (pendaftaran PAID)
   *  — bila ada, email memberi tahu PIC untuk membayar dulu. */
  firstInvoice?: { number: string; total: number; validUntil: Date } | null;
}

/** Bangun subjek + html + text email persetujuan pendaftaran (murni). */
export function buildRegistrationApprovedEmail(opts: RegistrationApprovedEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const isPaid = opts.startChoice === 'PAID';
  const subject = isPaid
    ? `[WOORK] Pendaftaran ${opts.companyName} disetujui — bayar invoice pertama untuk mengaktifkan workspace`
    : `[WOORK] Pendaftaran ${opts.companyName} disetujui — workspace Anda sudah aktif`;
  // Bayar-dulu (2026-12-03): pendaftaran PAID TIDAK langsung aktif —
  // invoice pertama sudah dibuat + dikirim, bayar dulu, modul dibuka
  // setelah tim WOORK memvalidasi pembayaran.
  const trialNote =
    opts.startChoice === 'TRIAL'
      ? `Masa trial Anda berjalan 30 hari${opts.trialEndsAt ? ` sampai ${formatTanggalWIB(opts.trialEndsAt)}` : ''}.`
      : opts.firstInvoice
        ? `Langganan Anda menunggu pembayaran pertama. Invoice pertama ${opts.firstInvoice.number} sebesar ${rp(opts.firstInvoice.total)} sudah dibuat dan dikirim ke email Anda — berlaku sampai ${formatTanggalJamWIB(opts.firstInvoice.validUntil)} WIB. Bayar via transfer bank, lalu modul paket Anda dibuka setelah tim WOORK memvalidasi pembayaran.`
        : 'Langganan Anda menunggu pembayaran pertama. Tim WOORK akan menerbitkan invoice pertama Anda — bayar via transfer bank, lalu modul paket Anda dibuka setelah tim WOORK memvalidasi pembayaran.';
  const readyLine = isPaid
    ? 'Selamat! Workspace perusahaan Anda sudah dibuat.'
    : 'Selamat! Workspace perusahaan Anda sudah dibuat dan siap dipakai.';
  const passwordHtml = opts.passwordReady
    ? `<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">Masuk dengan email <strong>${escapeHtml(opts.adminEmail)}</strong> dan kata sandi yang Anda buat saat mendaftar. Bila lupa kata sandi, atur ulang lewat <a href="${escapeHtml(opts.forgotPasswordUrl)}" style="color:#007AFD;">lupa password</a>.</p>`
    : `<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">Akun Client Admin Anda dibuat tanpa kata sandi. Atur kata sandi Anda dulu lewat <a href="${escapeHtml(opts.forgotPasswordUrl)}" style="color:#007AFD;">lupa password</a> (masukkan email <strong>${escapeHtml(opts.adminEmail)}</strong>), lalu masuk dengan kata sandi baru itu.</p>`;
  const passwordText = opts.passwordReady
    ? `Masuk dengan email ${opts.adminEmail} dan kata sandi yang Anda buat saat mendaftar. Bila lupa kata sandi, atur ulang lewat lupa password: ${opts.forgotPasswordUrl}`
    : `Akun Client Admin Anda dibuat tanpa kata sandi. Atur kata sandi Anda dulu lewat lupa password (${opts.forgotPasswordUrl}) dengan email ${opts.adminEmail}, lalu masuk dengan kata sandi baru itu.`;
  return registrationEmailShell({
    subject,
    greetingName: opts.picName,
    title: `Pendaftaran ${opts.companyName} disetujui`,
    htmlBody: `<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">${escapeHtml(readyLine)} ${escapeHtml(trialNote)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">Situs kantor Anda: <a href="${escapeHtml(opts.officeUrl)}" style="color:#007AFD;">${escapeHtml(opts.officeUrl)}</a></p>
${passwordHtml}
<p style="margin:0;font-size:13px;color:#6b7280;">Status pendaftaran Anda juga bisa dicek kapan saja di: <a href="${escapeHtml(opts.statusUrl)}" style="color:#007AFD;">${escapeHtml(opts.statusUrl)}</a></p>`,
    textBody: `${readyLine} ${trialNote}\n\nSitus kantor Anda: ${opts.officeUrl}\n\n${passwordText}\n\nStatus pendaftaran Anda juga bisa dicek kapan saja di: ${opts.statusUrl}`,
    button: { label: 'Masuk ke WOORK', url: opts.loginUrl },
  });
}

/** Kirim email persetujuan pendaftaran ke PIC. TIDAK PERNAH melempar. */
export async function sendRegistrationApprovedEmail(
  opts: RegistrationApprovedEmailOpts,
): Promise<MailSendResult & { messageId?: string }> {
  const { subject, html, text } = buildRegistrationApprovedEmail(opts);
  return sendSimpleEmail(opts.to, subject, html, text);
}

export interface RegistrationRevisionEmailOpts {
  to: string;
  picName: string;
  companyName: string;
  reason: string;
  resubmitUrl: string;
  statusUrl: string;
}

/** Bangun subjek + html + text email permintaan perbaikan (murni). */
export function buildRegistrationRevisionEmail(opts: RegistrationRevisionEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = `[WOORK] Pendaftaran ${opts.companyName} perlu diperbaiki`;
  return registrationEmailShell({
    subject,
    greetingName: opts.picName,
    title: `Pendaftaran ${opts.companyName} perlu diperbaiki`,
    htmlBody: `<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">Administrator Pusat meminta perbaikan pada pendaftaran Anda. Data yang sudah Anda isi tetap tersimpan — perbaiki bagian di bawah ini, lalu kirim ulang.</p>
<div style="margin:0 0 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:12px 14px;"><p style="margin:0 0 4px;font-size:13px;font-weight:700;color:#92400e;">Yang perlu diperbaiki</p><p style="margin:0;font-size:15px;line-height:1.7;color:#374151;">${escapeHtml(opts.reason)}</p></div>
<p style="margin:0;font-size:13px;color:#6b7280;">Status pendaftaran Anda juga bisa dicek kapan saja di: <a href="${escapeHtml(opts.statusUrl)}" style="color:#007AFD;">${escapeHtml(opts.statusUrl)}</a></p>`,
    textBody: `Administrator Pusat meminta perbaikan pada pendaftaran Anda. Data yang sudah Anda isi tetap tersimpan — perbaiki bagian di bawah ini, lalu kirim ulang.\n\nYang perlu diperbaiki:\n${opts.reason}\n\nStatus pendaftaran Anda juga bisa dicek kapan saja di: ${opts.statusUrl}`,
    button: { label: 'Perbaiki & Kirim Ulang', url: opts.resubmitUrl },
  });
}

/** Kirim email permintaan perbaikan ke PIC. TIDAK PERNAH melempar. */
export async function sendRegistrationRevisionEmail(
  opts: RegistrationRevisionEmailOpts,
): Promise<MailSendResult & { messageId?: string }> {
  const { subject, html, text } = buildRegistrationRevisionEmail(opts);
  return sendSimpleEmail(opts.to, subject, html, text);
}

export interface RegistrationRejectedEmailOpts {
  to: string;
  picName: string;
  companyName: string;
  reason: string;
  statusUrl: string;
  registerUrl: string;
}

/** Bangun subjek + html + text email penolakan pendaftaran (murni). */
export function buildRegistrationRejectedEmail(opts: RegistrationRejectedEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = `[WOORK] Pendaftaran ${opts.companyName} ditolak`;
  return registrationEmailShell({
    subject,
    greetingName: opts.picName,
    title: `Pendaftaran ${opts.companyName} ditolak`,
    htmlBody: `<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">Mohon maaf, Administrator Pusat menolak pendaftaran ini dengan alasan berikut:</p>
<div style="margin:0 0 12px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:12px 14px;"><p style="margin:0 0 4px;font-size:13px;font-weight:700;color:#991b1b;">Alasan penolakan</p><p style="margin:0;font-size:15px;line-height:1.7;color:#374151;">${escapeHtml(opts.reason)}</p></div>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">Anda dapat mendaftar ulang dari awal dengan data yang sudah diperbaiki.</p>
<p style="margin:0;font-size:13px;color:#6b7280;">Status pendaftaran ini bisa dicek di: <a href="${escapeHtml(opts.statusUrl)}" style="color:#007AFD;">${escapeHtml(opts.statusUrl)}</a></p>`,
    textBody: `Mohon maaf, Administrator Pusat menolak pendaftaran ini dengan alasan berikut:\n\nAlasan penolakan:\n${opts.reason}\n\nAnda dapat mendaftar ulang dari awal dengan data yang sudah diperbaiki.\n\nStatus pendaftaran ini bisa dicek di: ${opts.statusUrl}`,
    button: { label: 'Daftar Ulang', url: opts.registerUrl },
  });
}

/** Kirim email penolakan pendaftaran ke PIC. TIDAK PERNAH melempar. */
export async function sendRegistrationRejectedEmail(
  opts: RegistrationRejectedEmailOpts,
): Promise<MailSendResult & { messageId?: string }> {
  const { subject, html, text } = buildRegistrationRejectedEmail(opts);
  return sendSimpleEmail(opts.to, subject, html, text);
}

/* ------------------------------------------------------------------ */
/* Email keputusan verifikasi perusahaan aktif (ke pemilik perusahaan) */
/* ------------------------------------------------------------------ */

export interface CompanyVerificationEmailOpts {
  to: string;
  ownerName?: string;
  companyName: string;
  action: 'approve' | 'reject' | 'request-revision';
  /** Status perusahaan HASIL keputusan (TERVERIFIKASI / MENUNGGU_VERIFIKASI / PERLU_PERBAIKAN / DITOLAK). */
  verificationStatus: string;
  /** Label dokumen yang diputuskan pada aksi ini. */
  reviewedLabels: string[];
  /** Sisa dokumen DIAJUKAN setelah keputusan (hanya relevan untuk approve sebagian). */
  remainingPending: number;
  /** Alasan/catatan Master (wajib tampil untuk revisi & tolak). */
  note?: string | null;
  decidedAt: Date;
  /** Tautan ke halaman verifikasi tenant (https://<slug>.woork.id/perusahaan). */
  verificationUrl: string;
}

/** Bangun subjek + html + text email keputusan verifikasi perusahaan (murni). */
export function buildCompanyVerificationEmail(opts: CompanyVerificationEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const fullApprove = opts.action === 'approve' && opts.verificationStatus === 'TERVERIFIKASI';
  const partialApprove = opts.action === 'approve' && opts.verificationStatus !== 'TERVERIFIKASI';
  const subject = fullApprove
    ? `[WOORK] Verifikasi perusahaan ${opts.companyName} disetujui`
    : partialApprove
      ? `[WOORK] Verifikasi perusahaan ${opts.companyName} sebagian disetujui`
      : opts.action === 'reject'
        ? `[WOORK] Verifikasi perusahaan ${opts.companyName} ditolak`
        : `[WOORK] Verifikasi perusahaan ${opts.companyName} perlu diperbaiki`;
  const title = fullApprove
    ? `Verifikasi ${opts.companyName} disetujui`
    : partialApprove
      ? `Verifikasi ${opts.companyName} sebagian disetujui`
      : opts.action === 'reject'
        ? `Verifikasi ${opts.companyName} ditolak`
        : `Verifikasi ${opts.companyName} perlu diperbaiki`;
  const intro = fullApprove
    ? 'Selamat! Seluruh dokumen perusahaan Anda telah terverifikasi oleh Administrator Pusat. Perusahaan Anda kini berstatus Terverifikasi.'
    : partialApprove
      ? `${opts.reviewedLabels.length} dokumen Anda disetujui oleh Administrator Pusat. ${opts.remainingPending} dokumen masih menunggu penilaian — perusahaan Anda akan berstatus Terverifikasi setelah seluruh dokumen disetujui.`
      : opts.action === 'reject'
        ? 'Mohon maaf, Administrator Pusat menolak verifikasi perusahaan Anda dengan alasan berikut. Anda dapat mengajukan ulang setelah memperbaiki dokumen.'
        : 'Administrator Pusat meminta perbaikan pada dokumen perusahaan Anda. Dokumen yang sudah disetujui tetap tersimpan — perbaiki dokumen di bawah ini, lalu ajukan ulang verifikasi.';
  const docsHtml =
    opts.reviewedLabels.length > 0
      ? `<div style="margin:0 0 12px;"><p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#374151;">Dokumen yang diputuskan:</p><ul style="margin:0;padding-left:20px;font-size:15px;line-height:1.7;color:#374151;">${opts.reviewedLabels.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul></div>`
      : '';
  const docsText =
    opts.reviewedLabels.length > 0
      ? `\n\nDokumen yang diputuskan:\n${opts.reviewedLabels.map((l) => `- ${l}`).join('\n')}`
      : '';
  const noteBox =
    opts.note && opts.action !== 'approve'
      ? `<div style="margin:0 0 12px;background:${opts.action === 'reject' ? '#fef2f2;border:1px solid #fecaca' : '#fffbeb;border:1px solid #fde68a'};border-radius:8px;padding:12px 14px;"><p style="margin:0 0 4px;font-size:13px;font-weight:700;color:${opts.action === 'reject' ? '#991b1b' : '#92400e'};">${opts.action === 'reject' ? 'Alasan penolakan' : 'Yang perlu diperbaiki'}</p><p style="margin:0;font-size:15px;line-height:1.7;color:#374151;">${escapeHtml(opts.note)}</p></div>`
      : '';
  const noteText =
    opts.note && opts.action !== 'approve'
      ? `\n\n${opts.action === 'reject' ? 'Alasan penolakan' : 'Yang perlu diperbaiki'}:\n${opts.note}`
      : '';
  const decidedLine = `Keputusan ini dibuat pada ${formatTanggalJamWIB(opts.decidedAt)} WIB.`;
  return registrationEmailShell({
    subject,
    greetingName: opts.ownerName,
    title,
    htmlBody: `<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">${escapeHtml(intro)}</p>\n${docsHtml}${noteBox}\n<p style="margin:0;font-size:13px;color:#6b7280;">${escapeHtml(decidedLine)}</p>`,
    textBody: `${intro}${docsText}${noteText}\n\n${decidedLine}`,
    button: { label: 'Lihat Verifikasi Perusahaan', url: opts.verificationUrl },
  });
}

/** Kirim email keputusan verifikasi perusahaan ke pemilik. TIDAK PERNAH melempar. */
export async function sendCompanyVerificationEmail(
  opts: CompanyVerificationEmailOpts,
): Promise<MailSendResult & { messageId?: string }> {
  const { subject, html, text } = buildCompanyVerificationEmail(opts);
  return sendSimpleEmail(opts.to, subject, html, text);
}

/** Kirim email berisi tautan reset password (berlaku 1 jam). TIDAK PERNAH melempar. */
export async function sendPasswordResetEmail(to: string, link: string): Promise<MailSendResult> {
  const cfg = await getSmtpConfig();
  const transport = cfg ? await getSmtpTransporter() : null;
  if (!transport || !cfg) return { ok: false, reason: 'not_configured' };
  const safeLink = escapeHtml(link);
  try {
    await transport.sendMail({
      from: cfg.from,
      to,
      subject: '[WOORK] Reset password akun WOORK Anda',
      html: `<p>Halo,</p><p>Anda meminta reset password akun WOORK. Klik tautan berikut untuk mengatur password baru (berlaku 1 jam):</p><p><a href="${safeLink}">${safeLink}</a></p><p>Jika Anda tidak meminta reset ini, abaikan email ini.</p><p>— WOORK</p>`,
      text: `Halo,\n\nAnda meminta reset password akun WOORK. Buka tautan berikut untuk mengatur password baru (berlaku 1 jam):\n${link}\n\nJika Anda tidak meminta reset ini, abaikan email ini.\n\n— WOORK`,
    });
    return { ok: true };
  } catch (e: any) {
    const message = e?.message ? String(e.message) : 'Gagal mengirim email.';
    console.error('[mailer] sendPasswordResetEmail gagal:', message);
    return { ok: false, reason: 'send_failed', error: message };
  }
}

/* ------------------------------------------------------------------ */
/* Fase 2 audit (K-5/K-13/K-16): verifikasi email + pemberitahuan      */
/* ------------------------------------------------------------------ */

/** Tautan verifikasi email pendaftaran Jalur A (berlaku 24 jam). */
export async function sendEmailVerificationEmail(opts: {
  to: string;
  name: string;
  companyName: string;
  link: string;
}): Promise<MailSendResult> {
  const safeLink = escapeHtml(opts.link);
  const name = escapeHtml(opts.name);
  const company = escapeHtml(opts.companyName);
  return sendSimpleEmail(
    opts.to,
    '[WOORK] Verifikasi email untuk membuat kantor Anda',
    `<p>Halo ${name},</p><p>Anda mendaftarkan perusahaan <strong>${company}</strong> di WOORK. Klik tautan berikut untuk memverifikasi email ini dan membuat kantor Anda (berlaku 24 jam):</p><p><a href="${safeLink}">${safeLink}</a></p><p>Jika Anda tidak merasa mendaftar, abaikan email ini — kantor tidak akan dibuat.</p><p>— WOORK</p>`,
    `Halo ${opts.name},\n\nAnda mendaftarkan perusahaan ${opts.companyName} di WOORK. Buka tautan berikut untuk memverifikasi email ini dan membuat kantor Anda (berlaku 24 jam):\n${opts.link}\n\nJika Anda tidak merasa mendaftar, abaikan email ini — kantor tidak akan dibuat.\n\n— WOORK`,
  );
}

/**
 * Pemberitahuan generik ke pemilik email (K-13/K-16): ada percobaan
 * pendaftaran memakai email ini / pendaftaran sudah ada. Sengaja TANPA
 * token/tautan status agar tidak bisa dipakai membatalkan tautan
 * pemilik yang sah.
 */
export async function sendRegistrationNoticeEmail(opts: {
  to: string;
  companyName: string;
}): Promise<MailSendResult> {
  const company = escapeHtml(opts.companyName);
  return sendSimpleEmail(
    opts.to,
    '[WOORK] Pendaftaran perusahaan dengan email Anda',
    `<p>Halo,</p><p>Kami menerima pendaftaran perusahaan <strong>${company}</strong> yang memakai alamat email Anda, atau pendaftaran yang sama sudah tercatat sebelumnya.</p><p>Jika itu Anda, masuk ke WOORK untuk melihat status pendaftaran Anda. Jika bukan Anda, abaikan email ini — tidak ada kantor baru yang dibuat atas nama Anda tanpa verifikasi.</p><p>— WOORK</p>`,
    `Halo,\n\nKami menerima pendaftaran perusahaan ${opts.companyName} yang memakai alamat email Anda, atau pendaftaran yang sama sudah tercatat sebelumnya.\n\nJika itu Anda, masuk ke WOORK untuk melihat status pendaftaran Anda. Jika bukan Anda, abaikan email ini.\n\n— WOORK`,
  );
}
