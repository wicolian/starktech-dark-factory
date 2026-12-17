import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const page = build();

/** The operations dashboard: one document that holds its own style and script. */
export function dashboardPage(): { body: Buffer; headers: Record<string, string> } {
  return page;
}

function build() {
  const style = read('page.css');
  const script = read('page.js');
  const body = read('page.html')
    .replace('/* page.css */', () => style)
    .replace('/* page.js */', () => script);
  // The browser runs only these two texts and talks only to this service. The page evaluates no text;
  // 'unsafe-eval' is for browser checks, whose tools evaluate their conditions inside the page.
  const policy = [
    "default-src 'none'",
    `style-src '${hashOf(style)}'`,
    `script-src '${hashOf(script)}' 'unsafe-eval'`,
    "connect-src 'self'",
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ];
  return {
    body: Buffer.from(body),
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': policy.join('; '),
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  };
}

function read(name: string): string {
  return readFileSync(new URL(name, import.meta.url), 'utf8');
}

function hashOf(text: string): string {
  return `sha256-${createHash('sha256').update(text).digest('base64')}`;
}
