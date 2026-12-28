import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import 'katex/dist/katex.min.css';
import './styles.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { LucideProvider } from 'lucide-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { queryClient } from './api.ts';
import { Toasts } from './ui.tsx';
import { Guard, NewVersionBar } from './Guard.tsx';
import { languageReady } from './i18n.ts';
import { loadEditorSoon } from './lazyParts.tsx';

// Fields save on blur, so leave the current one before the page closes or reloads.
addEventListener('beforeunload', () => (document.activeElement as HTMLElement | null)?.blur());

// Once the words of the language it is in have come, unless they cannot: then in Korean.
void languageReady().finally(() => {
  createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Every icon is drawn with lines of the same width, whatever its size. Sizes are 12 beside small text, 14 small,
        16 in buttons and fields, 18 in bars and headers, and 32 on empty pages; 2 is the bold line. */}
    <LucideProvider size={16} strokeWidth={1.5} absoluteStrokeWidth>
      <QueryClientProvider client={queryClient}>
        <Guard kind="page">
          <App />
        </Guard>
        <Toasts />
        <NewVersionBar />
      </QueryClientProvider>
    </LucideProvider>
  </StrictMode>,
  );
  loadEditorSoon();
});
