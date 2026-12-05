import Image from 'next/image';
import { cn } from '@/lib/utils';

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('card p-5', className)}>{children}</div>;
}

export function CardTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h3 className={cn('text-[15px] font-semibold text-ink', className)}>{children}</h3>;
}

export function Badge({
  tone = 'gray',
  className,
  children,
}: {
  tone?: 'green' | 'amber' | 'blue' | 'red' | 'gray';
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        tone === 'green' && 'badge-green',
        tone === 'amber' && 'badge-amber',
        tone === 'blue' && 'badge-blue',
        tone === 'red' && 'badge-red',
        tone === 'gray' && 'badge-gray',
        className
      )}
    >
      {children}
    </span>
  );
}

export function Logo({ size = 40, withText = true }: { size?: number; withText?: boolean }) {
  // Logo resmi woork.id (wordmark + maskot, sudah ber-teks). withText dipertahankan
  // agar API pemanggil tidak berubah.
  if (!withText) {
    // Sidebar menciut: wordmark yang lebar (rasio 4:1) tidak muat di rel ikon —
    // dipaksa maxWidth malah gepeng. Sebagai gantinya tampilkan hanya jendela
    // maskot (dua mata) dari logo.png yang sama, via background-position:
    // maskot berada di x 520–1108 (lebar 588) dari logo 2081×509, jadi pada
    // ukuran `size` jendelanya diskalakan dengan s = size/588. Tanpa file
    // biner baru — logo-mark.png terpisah tidak bisa ikut snapshot push
    // GitHub (hanya UTF-8), jadi mark-nya diturunkan dari logo.png langsung.
    const s = size / 588;
    return (
      <span
        aria-label="woork.id"
        role="img"
        className="inline-block shrink-0 overflow-hidden"
        style={{
          width: size,
          height: size,
          backgroundImage: 'url(/logo.png)',
          backgroundRepeat: 'no-repeat',
          backgroundSize: `${2081 * s}px ${509 * s}px`,
          backgroundPosition: `${-520 * s}px ${(size - 509 * s) / 2}px`,
        }}
      />
    );
  }
  return (
    <span className="inline-flex items-center justify-center rounded-lg bg-white px-2 py-1.5 shadow-sm">
      <Image
        src="/logo.png"
        alt="woork.id"
        width={2081}
        height={509}
        priority
        style={{ height: size, width: 'auto' }}
      />
    </span>
  );
}

export function Avatar({
  name,
  size = 36,
  color,
  src,
}: {
  name: string;
  size?: number;
  color?: string;
  /** Foto profil (URL) — bila ada, foto yang tampil, bukan huruf awal. */
  src?: string | null;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className="rounded-full object-cover shrink-0 bg-slate-100"
        style={{ width: size, height: size }}
      />
    );
  }
  const initial = name.replace(/^(Bu|Pak)\s+/i, '').charAt(0).toUpperCase() || '?';
  const palette = ['#087BFF', '#8B5CF6', '#22C55E', '#F59E0B', '#EF4444', '#06B6D4'];
  const bg = color ?? palette[(name.charCodeAt(0) + name.length) % palette.length];
  return (
    <span
      className="inline-flex items-center justify-center rounded-full text-white font-bold shrink-0"
      style={{ width: size, height: size, background: bg, fontSize: size * 0.42 }}
      aria-hidden
    >
      {initial}
    </span>
  );
}
