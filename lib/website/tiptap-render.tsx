// Website Builder 2.0 (Fase 1) — renderer konten Tiptap (JSON) ke React.
//
// Tiptap menyimpan konten sebagai JSON doc (bukan HTML). Renderer ini
// mengubahnya menjadi elemen React TANPA dangerouslySetInnerHTML — tidak
// ada HTML mentah dari pengguna yang pernah disuntikkan ke halaman.
// Dipakai bersama oleh editor (preview Puck) dan renderer publik,
// sehingga keduanya selalu menampilkan hasil yang sama.
import type { ReactNode } from 'react';

export type TiptapNode = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
};

function renderText(node: TiptapNode, key: string | number): ReactNode {
  let out: ReactNode = node.text ?? '';
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') out = <strong key={key}>{out}</strong>;
    else if (mark.type === 'italic') out = <em key={key}>{out}</em>;
    else if (mark.type === 'strike') out = <s key={key}>{out}</s>;
    else if (mark.type === 'code') out = <code key={key} className="rounded bg-slate-100 px-1 py-0.5 text-[0.9em] dark:bg-slate-800">{out}</code>;
    else if (mark.type === 'link') {
      const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : '#';
      const safe = /^https?:\/\/|^mailto:|^#/.test(href) ? href : '#';
      out = <a key={key} href={safe} target={safe.startsWith('http') ? '_blank' : undefined} rel="noreferrer" className="text-brand hover:underline">{out}</a>;
    }
  }
  return <span key={key}>{out}</span>;
}

function renderNode(node: TiptapNode, key: string | number): ReactNode {
  const children = (node.content ?? []).map((c, i) => renderNode(c, `${key}-${i}`));
  switch (node.type) {
    case 'doc':
      return <div key={key} className="space-y-3">{children}</div>;
    case 'paragraph':
      return <p key={key} className="leading-relaxed">{children.length > 0 ? children : <br />}</p>;
    case 'heading': {
      const level = typeof node.attrs?.level === 'number' ? node.attrs.level : 2;
      if (level === 1) return <h1 key={key} className="text-2xl font-extrabold tracking-tight text-ink">{children}</h1>;
      if (level === 3) return <h3 key={key} className="text-lg font-bold text-ink">{children}</h3>;
      return <h2 key={key} className="text-xl font-bold text-ink">{children}</h2>;
    }
    case 'bulletList':
      return <ul key={key} className="list-disc space-y-1 pl-5 leading-relaxed">{children}</ul>;
    case 'orderedList':
      return <ol key={key} className="list-decimal space-y-1 pl-5 leading-relaxed">{children}</ol>;
    case 'listItem':
      return <li key={key}>{children}</li>;
    case 'blockquote':
      return <blockquote key={key} className="border-l-4 border-brand/40 pl-4 italic text-muted">{children}</blockquote>;
    case 'horizontalRule':
      return <hr key={key} className="border-line" />;
    case 'hardBreak':
      return <br key={key} />;
    case 'text':
      return renderText(node, key);
    default:
      return <span key={key}>{children}</span>;
  }
}

/** Ubah dokumen Tiptap JSON menjadi React. Nilai kosong/invalid → null. */
export function renderTiptapJson(doc: unknown): ReactNode {
  if (!doc || typeof doc !== 'object') return null;
  const d = doc as TiptapNode;
  if (d.type !== 'doc' || !Array.isArray(d.content)) return null;
  return renderNode(d, 'root');
}

/** Dokumen Tiptap kosong (dipakai sebagai nilai awal field rich text). */
export function emptyTiptapDoc(): TiptapNode {
  return { type: 'doc', content: [{ type: 'paragraph' }] };
}

/** Cek apakah dokumen Tiptap kosong (tanpa teks). */
export function isEmptyTiptapDoc(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return true;
  const d = doc as TiptapNode;
  const texts: string[] = [];
  const walk = (n: TiptapNode): void => {
    if (typeof n.text === 'string') texts.push(n.text);
    (n.content ?? []).forEach(walk);
  };
  walk(d);
  return texts.join('').trim().length === 0;
}
