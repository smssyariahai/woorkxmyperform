// Website Builder 2.0 (Fase 1) — field rich text Tiptap untuk Puck.
//
// Dipakai sebagai custom field (`type: 'custom'`) pada widget Text.
// Nilainya dokumen Tiptap JSON (bukan HTML) — konsisten dengan
// `lib/website/tiptap-render.tsx` dan aman dirender tanpa
// dangerouslySetInnerHTML.
'use client';

import { useEffect } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { CustomFieldRender } from '@measured/puck';
import { emptyTiptapDoc, type TiptapNode } from './tiptap-render';

const BTN =
  'rounded px-1.5 py-1 text-[12px] font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700';
const BTN_ACTIVE =
  'rounded bg-brand-900 px-1.5 py-1 text-[12px] font-semibold text-white';

export const TiptapField: CustomFieldRender<TiptapNode> = ({ value, onChange }) => {
  const editor = useEditor({
    extensions: [StarterKit],
    content: value && typeof value === 'object' && (value as TiptapNode).type === 'doc'
      ? (value as Record<string, unknown>)
      : emptyTiptapDoc(),
    onUpdate: ({ editor: ed }) => {
      onChange(ed.getJSON() as TiptapNode);
    },
    editorProps: {
      attributes: {
        class:
          'min-h-[120px] max-h-[320px] overflow-y-auto rounded-b-md border border-line bg-white px-3 py-2 text-[13.5px] leading-relaxed text-ink outline-none focus:border-brand-500 dark:bg-slate-900 dark:text-slate-100',
      },
    },
  });

  // Nilai berubah dari luar (undo Puck / muat dokumen lain) → sinkronkan editor.
  useEffect(() => {
    if (!editor) return;
    const current = JSON.stringify(editor.getJSON());
    const next = JSON.stringify(
      value && typeof value === 'object' && (value as TiptapNode).type === 'doc'
        ? value
        : emptyTiptapDoc(),
    );
    if (current !== next) {
      editor.commands.setContent(
        (value as Record<string, unknown>) ?? emptyTiptapDoc(),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, editor]);

  if (!editor) return <div className="rounded-md border border-line p-3 text-[13px] text-muted">Memuat editor…</div>;

  const b = (active: boolean) => (active ? BTN_ACTIVE : BTN);
  return (
    <div className="overflow-hidden rounded-md border border-line">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-line bg-slate-50 px-1 py-1 dark:bg-slate-800">
        <button type="button" className={b(editor.isActive('bold'))} onClick={() => editor.chain().focus().toggleBold().run()} title="Tebal"><b>B</b></button>
        <button type="button" className={b(editor.isActive('italic'))} onClick={() => editor.chain().focus().toggleItalic().run()} title="Miring"><i>I</i></button>
        <button type="button" className={b(editor.isActive('strike'))} onClick={() => editor.chain().focus().toggleStrike().run()} title="Coret"><s>S</s></button>
        <button type="button" className={b(editor.isActive('heading', { level: 2 }))} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} title="Judul 2">H2</button>
        <button type="button" className={b(editor.isActive('heading', { level: 3 }))} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} title="Judul 3">H3</button>
        <button type="button" className={b(editor.isActive('bulletList'))} onClick={() => editor.chain().focus().toggleBulletList().run()} title="Daftar poin">• Daftar</button>
        <button type="button" className={b(editor.isActive('orderedList'))} onClick={() => editor.chain().focus().toggleOrderedList().run()} title="Daftar bernomor">1. Daftar</button>
        <button type="button" className={b(editor.isActive('blockquote'))} onClick={() => editor.chain().focus().toggleBlockquote().run()} title="Kutipan">❝</button>
        <span className="mx-1 h-4 w-px bg-line" />
        <button type="button" className={BTN} disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()} title="Urungkan">↩</button>
        <button type="button" className={BTN} disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()} title="Ulangi">↪</button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
};
