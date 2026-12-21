/**
 * The dashboard's single page. Script and styles are separate files; it also opens in an application with a strict
 * content security policy (CSP).
 */
export function page(title: string, base: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="robots" content="noindex" />
    <base href="${escape(base)}/" />
    <title>${escape(title)}</title>
    <link rel="stylesheet" href="styles.css" />
    <script type="module" src="client/main.js"></script>
  </head>
  <body>
    <main id="app" data-title="${escape(title)}"><p class="loading">Loading…</p></main>
    <noscript><p class="loading">This page needs JavaScript.</p></noscript>
  </body>
</html>
`;
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}
