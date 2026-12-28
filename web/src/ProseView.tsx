import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect } from 'react';
import type { RichNode } from '../../shared/richText.ts';
import { parseDirective } from './livenote/commands.ts';
import { bodyExtensions } from './livenote/extensions.ts';
import { toBlocks } from './livenote/markdown.ts';

/** Text as it looks in the editor, but only to read. */
export function ProseView({ doc, markdown }: { doc?: RichNode | null; markdown?: string }) {
  const editor = useEditor({ extensions: bodyExtensions, editable: false });
  const value = JSON.stringify([doc, markdown]);
  useEffect(() => {
    const content = markdown === undefined
      ? doc
      : { type: 'doc', content: toBlocks(markdown, parseDirective(''), editor.schema).map((b) => b.toJSON()) };
    editor.commands.setContent(content ?? null, { emitUpdate: false });
  }, [editor, value]);
  return <EditorContent editor={editor} className="prose" />;
}

