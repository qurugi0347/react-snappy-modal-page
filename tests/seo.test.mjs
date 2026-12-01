import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import puppeteer from "puppeteer";
import { preview, transformWithEsbuild } from "vite";

const { code } = await transformWithEsbuild(
  await readFile("src/routes.ts", "utf8"),
  "src/routes.ts",
);
const {
  basePath,
  DEFAULT_SITE_URL,
  docRoutes,
  joinBase,
  localizedPath,
  normalizeBase,
  normalizeSiteUrl,
  pagePaths,
  publicPath,
  resolveRoute,
  siteUrl,
  supportedLanguages,
} = await import("data:text/javascript," + encodeURIComponent(code));

const translations = Object.fromEntries(
  await Promise.all(
    supportedLanguages.map(async language => [
      language,
      JSON.parse(await readFile(`src/i18n/locales/${language}.json`, "utf8")),
    ]),
  ),
);
const ogLocales = { en: "en_US", ko: "ko_KR", zh: "zh_CN" };
const expectedAlternates = path => [
  ...supportedLanguages.map(language => [
    language,
    siteUrl + localizedPath(path, language),
  ]),
  ["x-default", siteUrl + path],
];
const expectedContent = (path, language) => {
  const resource = translations[language];
  const page = Object.keys(docRoutes).find(key => docRoutes[key] === path);
  return page
    ? { ...resource.docs[page], paragraph: resource.docs[page].lead }
    : {
        meta: resource.home.meta,
        title: resource.hero.title,
        paragraph: resource.hero.subtitle,
      };
};

function assertPage(document, path, language) {
  const content = expectedContent(path, language);
  assert.equal(document.language, language);
  assert.deepEqual(document.titles, [content.meta.title]);
  assert.deepEqual(document.descriptions, [content.meta.description]);
  assert.deepEqual(document.canonicals, [
    siteUrl + localizedPath(path, language),
  ]);
  assert.deepEqual(document.alternates.sort(), expectedAlternates(path).sort());
  assert.deepEqual(document.ogUrls, document.canonicals);
  assert.deepEqual(document.ogTitles, document.titles);
  assert.deepEqual(document.ogDescriptions, document.descriptions);
  assert.deepEqual(document.twitterTitles, document.titles);
  assert.deepEqual(document.twitterDescriptions, document.descriptions);
  assert.deepEqual(document.ogLocales, [ogLocales[language]]);
  assert.deepEqual(
    document.ogAlternates.sort(),
    supportedLanguages
      .filter(alternate => alternate !== language)
      .map(alternate => ogLocales[alternate])
      .sort(),
  );
  assert.deepEqual(document.robots, []);
  assertStructuredData(document.jsonLd, path, language, content);
  assert.deepEqual(document.headings, [content.title]);
  assert.ok(
    document.body.includes(content.paragraph.replaceAll("`", "")),
    `Missing translated body for ${language}:${path}`,
  );
  for (const href of document.internalLinks) {
    assert.ok(
      pagePaths.some(
        base => new URL(href, siteUrl).pathname === publicPath(base, language),
      ),
      `Link lost its language or base path: ${href}`,
    );
  }
  assert.deepEqual(
    document.switcherLinks,
    expectedAlternates(path)
      .slice(0, 3)
      .map(([language, url]) => [language, new URL(url).pathname]),
  );
}

function assertStructuredData(jsonLd, path, language, content) {
  assert.equal(jsonLd.length, 1, "Expected exactly one JSON-LD script");
  const data = JSON.parse(jsonLd[0]);
  assert.equal(data["@context"], "https://schema.org");
  const nodes = Object.fromEntries(
    data["@graph"].map(node => [node["@type"], node]),
  );
  const url = siteUrl + localizedPath(path, language);
  assert.equal(nodes.WebSite.url, siteUrl + "/");
  const page = Object.keys(docRoutes).find(key => docRoutes[key] === path);
  if (!page) {
    assert.deepEqual(Object.keys(nodes).sort(), [
      "SoftwareApplication",
      "WebSite",
    ]);
    assert.equal(nodes.SoftwareApplication.url, url);
    assert.equal(nodes.SoftwareApplication.inLanguage, language);
    assert.equal(
      nodes.SoftwareApplication.description,
      content.meta.description,
    );
    return;
  }
  assert.deepEqual(Object.keys(nodes).sort(), [
    "BreadcrumbList",
    "TechArticle",
    "WebSite",
  ]);
  assert.equal(nodes.TechArticle.url, url);
  assert.equal(nodes.TechArticle.headline, content.meta.title);
  assert.equal(nodes.TechArticle.description, content.meta.description);
  assert.equal(nodes.TechArticle.inLanguage, language);
  assert.deepEqual(
    nodes.BreadcrumbList.itemListElement.map(item => [
      item.position,
      item.name,
      item.item,
    ]),
    [
      [1, "React Snappy Modal", siteUrl + localizedPath("/", language)],
      [2, content.navTitle, url],
    ],
  );
}

// The same DOM extraction checks inert build HTML and the live React page.
function extractDocument(html) {
  const doc = html
    ? new DOMParser().parseFromString(html, "text/html")
    : document;
  const values = (selector, attribute) =>
    [...doc.querySelectorAll(selector)].map(node =>
      attribute ? node.getAttribute(attribute) : node.textContent,
    );
  return {
    language: doc.documentElement.lang,
    titles: values("title"),
    descriptions: values('meta[name="description"]', "content"),
    canonicals: values('link[rel="canonical"]', "href"),
    alternates: [...doc.querySelectorAll('link[rel="alternate"]')].map(node => [
      node.getAttribute("hreflang"),
      node.getAttribute("href"),
    ]),
    ogUrls: values('meta[property="og:url"]', "content"),
    ogTitles: values('meta[property="og:title"]', "content"),
    ogDescriptions: values('meta[property="og:description"]', "content"),
    twitterTitles: values('meta[name="twitter:title"]', "content"),
    twitterDescriptions: values('meta[name="twitter:description"]', "content"),
    ogLocales: values('meta[property="og:locale"]', "content"),
    ogAlternates: values('meta[property="og:locale:alternate"]', "content"),
    robots: values('meta[name="robots"]', "content"),
    jsonLd: values('script[type="application/ld+json"]'),
    headings: values("h1"),
    body: doc.body.textContent.replace(/\s+/g, " ").trim(),
    internalLinks: values('a[href^="/"]:not([hreflang])', "href"),
    switcherLinks: [...doc.querySelectorAll("a[hreflang]")].map(node => [
      node.getAttribute("hreflang"),
      node.getAttribute("href"),
    ]),
  };
}

describe("GIVEN: supported language URLs", () => {
  it("WHEN: resolving paths THEN: preserve English URLs, normalize slashes and reject unknown routes", () => {
    for (const language of supportedLanguages) {
      for (const path of pagePaths) {
        const url = localizedPath(path, language);
        for (const pathname of [url, url.slice(0, -1) || "/"]) {
          assert.deepEqual(resolveRoute(pathname), {
            language,
            path,
            found: true,
          });
        }
      }
    }
    for (const pathname of [
      "/missing/",
      "/en/docs/api/",
      "/fr/docs/api/",
      "/korean/",
    ]) {
      assert.deepEqual(resolveRoute(pathname), {
        language: "en",
        path: "/",
        found: false,
      });
    }
    assert.deepEqual(resolveRoute("/ko/missing/"), {
      language: "ko",
      path: "/",
      found: false,
    });
    assert.deepEqual(resolveRoute("/zh/docs/api/extra/"), {
      language: "zh",
      path: "/",
      found: false,
    });
    assert.deepEqual(resolveRoute(publicPath(docRoutes.api, "ko")), {
      language: "ko",
      path: docRoutes.api,
      found: true,
    });
    assert.deepEqual(resolveRoute(publicPath("/", "en")), {
      language: "en",
      path: "/",
      found: true,
    });
    assert.deepEqual(resolveRoute(`${basePath}missing/`), {
      language: "en",
      path: "/",
      found: false,
    });
    assert.equal(normalizeBase(undefined), "/");
    assert.equal(normalizeBase(""), "/");
    assert.equal(normalizeBase("/"), "/");
    assert.equal(
      normalizeBase("react-snappy-modal-page"),
      "/react-snappy-modal-page/",
    );
    assert.equal(normalizeSiteUrl(undefined), DEFAULT_SITE_URL);
    assert.equal(
      normalizeSiteUrl("https://example.com/"),
      "https://example.com",
    );
    assert.equal(joinBase("/", "/ko/"), "/ko/");
    assert.equal(joinBase("/docs/", "/"), "/docs/");
    assert.equal(joinBase("/docs/", "/ko/"), "/docs/ko/");
  });
});

describe("GIVEN: a production build", () => {
  let server;
  let browser;
  let page;
  let origin;
  const errors = [];

  before(async () => {
    server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
    origin = server.resolvedUrls.local[0];
    browser = await puppeteer.launch({ headless: true });
    page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on("request", request => {
      if (request.url().startsWith(origin)) request.continue();
      else request.abort();
    });
  });

  after(async () => {
    await browser?.close();
    if (server) await new Promise(resolve => server.httpServer.close(resolve));
  });

  it("WHEN: parsing every build HTML THEN: exactly fifteen pages have translated content and reciprocal SEO", async () => {
    const files = await readdir("dist", { recursive: true });
    const expectedPaths = supportedLanguages.flatMap(language =>
      pagePaths.map(
        path => localizedPath(path, language).slice(1) + "index.html",
      ),
    );
    assert.deepEqual(
      files.filter(file => file.endsWith("index.html")).sort(),
      expectedPaths.sort(),
    );
    for (const language of supportedLanguages) {
      for (const path of pagePaths) {
        const html = await readFile(
          "dist" + localizedPath(path, language) + "index.html",
          "utf8",
        );
        const document = await page.evaluate(extractDocument, html);
        assertPage(document, path, language);
        assert.ok(
          html.includes(`${basePath}assets/`),
          `Asset URL is missing the base path for ${language}:${path}`,
        );
      }
    }
  });

  it("WHEN: parsing sitemap XML THEN: its exact URL and alternate sets match all fifteen pages", async () => {
    const xml = await readFile("dist/sitemap.xml", "utf8");
    const entries = await page.evaluate(xml => {
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.querySelector("parsererror"))
        throw new Error("Invalid sitemap XML");
      return [...doc.getElementsByTagName("url")].map(node => ({
        url: node.getElementsByTagName("loc")[0].textContent,
        lastmod: node.getElementsByTagName("lastmod")[0]?.textContent,
        alternates: [
          ...node.getElementsByTagNameNS(
            "http://www.w3.org/1999/xhtml",
            "link",
          ),
        ].map(link => [
          link.getAttribute("hreflang"),
          link.getAttribute("href"),
        ]),
      }));
    }, xml);
    const expectedUrls = supportedLanguages.flatMap(language =>
      pagePaths.map(path => siteUrl + localizedPath(path, language)),
    );
    assert.deepEqual(
      entries.map(entry => entry.url).sort(),
      expectedUrls.sort(),
    );
    for (const entry of entries) {
      const { path } = resolveRoute(new URL(entry.url).pathname);
      assert.deepEqual(entry.alternates, expectedAlternates(path));
      assert.match(entry.lastmod, /^\d{4}-\d{2}-\d{2}$/);
    }
    const robots = await readFile("dist/robots.txt", "utf8");
    assert.match(robots, new RegExp(`Sitemap: ${siteUrl}/sitemap.xml`));
    assert.equal(await readFile("dist/.nojekyll", "utf8"), "");
    const notFound = await readFile("dist/404.html", "utf8");
    const home = await readFile("dist/index.html", "utf8");
    assert.notEqual(notFound, home);
    assert.match(notFound, /data-page="not-found"/);
    assert.match(notFound, /<h1>Page not found<\/h1>/);
    assert.match(notFound, /noindex, follow/);
    assert.match(notFound, new RegExp(`href="${basePath}"`));
    assert.match(notFound, new RegExp(`href="${basePath}ko/"`));
    assert.match(notFound, new RegExp(`href="${basePath}zh/"`));
    assert.doesNotMatch(notFound, /The Modern React Modal Library/);
    assert.doesNotMatch(notFound, /<script type="module"/);
    assert.doesNotMatch(notFound, /application\/ld\+json/);
  });

  it("WHEN: navigating with conflicting storage and navigator THEN: the URL controls all fifteen live pages", async () => {
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("i18nextLng", "ko-KR");
      Object.defineProperty(navigator, "language", { get: () => "zh-CN" });
    });
    for (const language of supportedLanguages) {
      for (const path of pagePaths) {
        await page.goto(origin + localizedPath(path, language).slice(1), {
          waitUntil: "networkidle0",
        });
        assert.equal(
          page.url(),
          origin + localizedPath(path, language).slice(1),
        );
        const document = await page.evaluate(extractDocument);
        assertPage(document, path, language);
      }
    }
    assert.deepEqual(errors, []);
  });

  it("WHEN: switching languages THEN: keep the document, query and anchor through full navigation", async () => {
    const path = docRoutes.api;
    const suffix = "?source=seo#options";
    await page.goto(origin + localizedPath(path, "ko").slice(1) + suffix, {
      waitUntil: "networkidle0",
    });
    for (const language of ["zh", "en", "ko"]) {
      await page.click("header button");
      await Promise.all([
        page.waitForNavigation({ waitUntil: "networkidle0" }),
        page.click(`header a[hreflang="${language}"]`),
      ]);
      assert.equal(
        page.url(),
        origin + localizedPath(path, language).slice(1) + suffix,
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.lang),
        language,
      );
      assert.equal(
        await page.evaluate(() => localStorage.getItem("i18nextLng")),
        "ko-KR",
      );
    }
    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle0" }),
      page.click(
        `header nav a[href="${publicPath(docRoutes.gettingStarted, "ko")}"]`,
      ),
    ]);
    assert.equal(page.url(), origin + "ko/docs/getting-started/");
    assert.deepEqual(errors, []);
  });

  it("WHEN: loading unknown paths or omitting a slash THEN: avoid indexing fallback pages and use normalized canonicals", async () => {
    for (const pathname of [
      "/missing/",
      "/ko/missing/",
      "/zh/missing/",
      "/en/docs/api/",
    ]) {
      await page.goto(origin + pathname.slice(1), {
        waitUntil: "networkidle0",
      });
      const document = await page.evaluate(extractDocument);
      const { language } = resolveRoute(pathname);
      assert.equal(document.language, language);
      assert.deepEqual(document.robots, ["noindex, follow"]);
      assert.deepEqual(document.alternates, []);
      assert.deepEqual(document.jsonLd, []);
      assert.deepEqual(document.canonicals, [
        siteUrl + localizedPath("/", language),
      ]);
    }
    await page.goto(origin + "ko/docs/api", { waitUntil: "networkidle0" });
    assertPage(await page.evaluate(extractDocument), docRoutes.api, "ko");
    assert.deepEqual(errors, []);
  });
});
