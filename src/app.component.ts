
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { GeminiService } from './services/gemini.service';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

interface Middleware {
  key: string;
  name: string;
  description: string;
  iconPath: string;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppComponent {
  private readonly geminiService = inject(GeminiService);
  private readonly sanitizer = inject(DomSanitizer);

  // --- STATE SIGNALS ---
  prompt = signal<string>('Explain what a badword is.');
  middlewares = signal<{ [key: string]: boolean }>({
    logging: true,
    caching: false,
    rag: false,
    guardrails: true,
  });
  response = signal<string>('');
  logs = signal<string[]>([]);
  cache = signal<Map<string, string>>(new Map());
  isLoading = signal<boolean>(false);
  error = signal<string | null>(null);

  // --- DERIVED STATE (COMPUTED SIGNALS) ---
  cachedItems = computed(() => Array.from(this.cache().entries()).map(([key, value]) => ({ key, value })));
  
  middlewareOptions = signal<Middleware[]>([
    { key: 'logging', name: 'Logging Middleware', description: 'Logs requests and responses from the model.', iconPath: 'M3.75 9.75h16.5m-16.5 4.5h16.5m-16.5 4.5h16.5m-16.5-13.5h16.5' },
    { key: 'caching', name: 'Caching Middleware', description: 'Caches responses to avoid redundant API calls.', iconPath: 'M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9' },
    { key: 'rag', name: 'RAG Middleware', description: 'Adds retrieved context to the prompt before sending.', iconPath: 'M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25' },
    { key: 'guardrails', name: 'Guardrails Middleware', description: 'Filters the model\'s response for sensitive content.', iconPath: 'M12 9v3.75m0-10.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.75c0 5.592 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.57-.598-3.75h-.152c-3.196 0-6.1-1.249-8.25-3.286zm0 13.036h.008v.008h-.008v-.008z' },
  ]);

  formattedResponse = computed((): SafeHtml => {
    let text = this.response();
    text = text.replace(/\[REDACTED\]/g, '<span class="px-2 py-1 bg-red-200 text-red-800 font-bold rounded">REDACTED</span>');
    text = text.replace(/\n/g, '<br>');
    return this.sanitizer.bypassSecurityTrustHtml(text);
  });

  // --- ACTIONS ---
  toggleMiddleware(key: string): void {
    this.middlewares.update(current => ({
      ...current,
      [key]: !current[key],
    }));
  }

  async generateResponse(): Promise<void> {
    if (!this.prompt() || this.isLoading()) return;

    this.isLoading.set(true);
    this.response.set('');
    this.error.set(null);
    this.logs.set([]);

    const addLog = (message: string) => this.logs.update(l => [...l, message]);

    try {
      let currentPrompt = this.prompt();
      const enabledMiddlewares = this.middlewares();

      addLog('--- Pipeline Started ---');

      // 1. RAG Middleware (modifies prompt)
      if (enabledMiddlewares.rag) {
        addLog('[RAG] Prepending context to prompt.');
        const ragContext = 'The AI SDK provides a Language Model Middleware specification. A "badword" is a term considered offensive or inappropriate.';
        currentPrompt = `Use the following information to answer the question:\n${ragContext}\n\nUser Question: ${currentPrompt}`;
      }

      // 2. Caching Middleware (short-circuits if hit)
      if (enabledMiddlewares.caching) {
        if (this.cache().has(currentPrompt)) {
          addLog(`[Cache] HIT! Retrieving response from cache.`);
          const cachedResponse = this.cache().get(currentPrompt)!;
          this.response.set(cachedResponse);
          addLog('--- Pipeline Finished (Cache Hit) ---');
          this.isLoading.set(false);
          return;
        }
        addLog(`[Cache] MISS. Proceeding to model.`);
      }

      // 3. Logging Middleware (pre-call)
      if (enabledMiddlewares.logging) {
        addLog(`[Logger] Calling model with prompt:\n"${currentPrompt}"`);
      }

      // 4. Model Call
      let modelResponse = await this.geminiService.generateContent(currentPrompt);

      // 5. Logging Middleware (post-call)
      if (enabledMiddlewares.logging) {
        addLog(`[Logger] Model returned a response.`);
      }

      // 6. Guardrails Middleware (modifies response)
      if (enabledMiddlewares.guardrails) {
        addLog('[Guardrail] Scanning response for "badword".');
        const originalResponse = modelResponse;
        modelResponse = modelResponse.replace(/badword/gi, '[REDACTED]');
        if (originalResponse !== modelResponse) {
          addLog('[Guardrail] Redacted sensitive content.');
        } else {
          addLog('[Guardrail] No sensitive content found.');
        }
      }

      // 7. Caching Middleware (stores response)
      if (enabledMiddlewares.caching) {
        this.cache.update(c => c.set(currentPrompt, modelResponse));
        addLog('[Cache] Stored new response in cache.');
      }

      this.response.set(modelResponse);
      addLog('--- Pipeline Finished (Success) ---');
    } catch (e: unknown) {
      const errorMessage = e instanceof Error ? e.message : 'An unknown error occurred.';
      this.error.set(errorMessage);
      addLog(`--- Pipeline Finished (Error) ---`);
      addLog(`ERROR: ${errorMessage}`);
      console.error(e);
    } finally {
      this.isLoading.set(false);
    }
  }
}
