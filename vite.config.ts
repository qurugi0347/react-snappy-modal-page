import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import wyw from "@wyw-in-js/vite";
import prerender from "@prerenderer/rollup-plugin";
import {
  basePath,
  joinBase,
  localizedPath,
  pagePaths,
  siteUrl,
  supportedLanguages,
  type SupportedLanguage,
} from "./src/routes";

const routes = supportedLanguages.flatMap(language =>
  pagePaths.map(path => localizedPath(path, language)),
);

const lastmod = new Date().toISOString().slice(0, 10);

function absoluteUrl(path: string, language: SupportedLanguage) {
  return siteUrl + localizedPath(path, language);
}

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pagePaths
  .flatMap(path => {
    const alternates = [...supportedLanguages, "x-default" as const]
      .map(language => {
        const url = absoluteUrl(
          path,
          language === "x-default" ? "en" : language,
        );
        return `    <xhtml:link rel="alternate" hreflang="${language}" href="${url}" />`;
      })
      .join("\n");
    return supportedLanguages.map(
      language => `  <url>
    <loc>${absoluteUrl(path, language)}</loc>
    <lastmod>${lastmod}</lastmod>
${alternates}
  </url>`,
    );
  })
  .join("\n")}
</urlset>
`;

const robots = `User-agent: *
Allow: /

Sitemap: ${siteUrl}/sitemap.xml
`;

function notFoundPage() {
  const home = joinBase(basePath, "/");
  const icon = joinBase(basePath, "/vite.svg");
  const languages = [
    ["en", "English", home],
    ["ko", "한국어", joinBase(basePath, "/ko/")],
    ["zh", "中文", joinBase(basePath, "/zh/")],
  ] as const;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Page not found · React Snappy Modal</title>
    <meta name="description" content="The page you requested is not part of the React Snappy Modal documentation." />
    <meta name="robots" content="noindex, follow" />
    <link rel="icon" type="image/svg+xml" href="${icon}" />
    <style>
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 2rem 1rem;
        background: #fff;
        color: #1f2937;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      }
      main { width: min(100%, 36rem); }
      p { color: #4b5563; line-height: 1.6; }
      .code { margin: 0 0 0.5rem; font-weight: 700; letter-spacing: 0.08em; color: #6b7280; }
      h1 { margin: 0 0 0.75rem; font-size: 2rem; color: #111827; }
      a { color: #111827; }
      .home {
        display: inline-block;
        margin: 0.5rem 0 1.5rem;
        padding: 0.7rem 1rem;
        border-radius: 0.375rem;
        background: #111827;
        color: #fff;
        text-decoration: none;
        font-weight: 600;
      }
      nav { display: flex; gap: 1rem; }
      nav a { color: #4b5563; }
    </style>
  </head>
  <body>
    <main data-page="not-found">
      <p class="code">404</p>
      <h1>Page not found</h1>
      <p>This address is not a page on the React Snappy Modal docs. The link may be out of date, or the path may be missing a trailing slash.</p>
      <a class="home" href="${home}">Back to the documentation</a>
      <nav aria-label="Languages">
        ${languages
          .map(
            ([language, label, href]) =>
              `<a href="${href}" hreflang="${language}" lang="${language}">${label}</a>`,
          )
          .join("\n        ")}
      </nav>
    </main>
  </body>
</html>
`;
}

// Prerender visits app paths (`/ko/docs/api/`) while built assets are requested
// at the project-page base (`/react-snappy-modal-page/assets/...`). The
// prerender server looks bundle files up by the request path, so strip the
// base before that lookup. Output HTML stays at `dist/<app-path>/index.html`,
// which is what GitHub Pages serves under the project URL.
function stripBaseFromAssetRequest(assetUrl: string) {
  if (basePath === "/") return assetUrl;
  const prefix = basePath.slice(1);
  const bare = prefix.slice(0, -1);
  if (assetUrl === bare) return "index.html";
  if (assetUrl.startsWith(prefix)) return assetUrl.slice(prefix.length);
  return assetUrl;
}

// https://vite.dev/config/
export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    wyw(),
    {
      name: "pages-metadata",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "sitemap.xml",
          source: sitemap,
        });
        this.emitFile({
          type: "asset",
          fileName: "robots.txt",
          source: robots,
        });
        this.emitFile({
          type: "asset",
          fileName: "404.html",
          source: notFoundPage(),
        });
        this.emitFile({
          type: "asset",
          fileName: ".nojekyll",
          source: "",
        });
      },
    },
    prerender({
      routes,
      urlModifier: stripBaseFromAssetRequest,
      renderer: "@prerenderer/renderer-puppeteer",
      rendererOptions: {
        maxConcurrentRoutes: 4,
        skipThirdPartyRequests: true,
        launchOptions: process.env.PUPPETEER_EXECUTABLE_PATH
          ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }
          : undefined,
        // Wait until react-helmet-async has written the page head.
        // Not using renderAfterElementExists: it races against a never-resolving
        // page.evaluate promise that Chrome may GC ("Promise was collected").
        pageHandler: async page => {
          await page.waitForSelector('link[rel="canonical"][data-rh]', {
            timeout: 30_000,
          });
        },
        // Render English regardless of the build machine's locale
        pageSetup: page =>
          page.evaluateOnNewDocument(() =>
            Object.defineProperty(navigator, "language", {
              get: () => "en-US",
            }),
          ),
      },
    }),
  ],
});
