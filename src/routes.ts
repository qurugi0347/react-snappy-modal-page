/// <reference types="vite/client" />

declare global {
  interface ImportMetaEnv {
    readonly VITE_SITE_URL?: string;
  }
}

export const DEFAULT_BASE_PATH = "/react-snappy-modal-page/";
export const DEFAULT_SITE_URL =
  "https://qurugi0347.github.io/react-snappy-modal-page";

export const supportedLanguages = ["en", "ko", "zh"] as const;
export type SupportedLanguage = (typeof supportedLanguages)[number];

export const docRoutes = {
  gettingStarted: "/docs/getting-started/",
  api: "/docs/api/",
  asyncConfirmation: "/guides/async-confirmation/",
  modalLayers: "/guides/modal-layers/",
} as const;

export type DocPage = keyof typeof docRoutes;

export const pagePaths = ["/", ...Object.values(docRoutes)];

// `import.meta.env.BASE_URL` / `VITE_SITE_URL` are the Vite build values.
// Node (vite.config, the SEO tests) does not populate `import.meta.env`, so
// those entry points read the same names from the process environment.
const viteBase = import.meta.env && import.meta.env.BASE_URL;
const viteSiteUrl = import.meta.env && import.meta.env.VITE_SITE_URL;

function asString(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function nodeEnv(name: string) {
  const env = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  // Distinguish an unset variable from an explicit empty one. configure-pages
  // reports base_path as "" when the site is served at the domain root.
  if (!env || !Object.prototype.hasOwnProperty.call(env, name))
    return undefined;
  return env[name];
}

export function normalizeBase(value: string | undefined) {
  if (!value || value === "/") return "/";
  const trimmed = value.trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

export function normalizeSiteUrl(value: string | undefined) {
  const raw = asString(value)?.trim() || DEFAULT_SITE_URL;
  return raw.replace(/\/+$/, "");
}

export function joinBase(base: string, appPath: string) {
  if (base === "/") return appPath;
  const prefix = base.endsWith("/") ? base.slice(0, -1) : base;
  return appPath === "/" ? `${prefix}/` : `${prefix}${appPath}`;
}

export const basePath = normalizeBase(
  asString(viteBase) ??
    nodeEnv("BASE_PATH") ??
    nodeEnv("BASE_URL") ??
    DEFAULT_BASE_PATH,
);

export const siteUrl = normalizeSiteUrl(
  asString(viteSiteUrl) ?? nodeEnv("VITE_SITE_URL"),
);

export function localizedPath(path: string, language: SupportedLanguage) {
  return language === "en" ? path : `/${language}${path}`;
}

// Root-relative href, including the project-page base path.
export function publicPath(path: string, language: SupportedLanguage) {
  return joinBase(basePath, localizedPath(path, language));
}

export function stripBase(pathname: string) {
  if (basePath === "/") return pathname;
  const prefix = basePath.slice(0, -1);
  if (pathname === prefix || pathname === `${prefix}/`) return "/";
  if (pathname.startsWith(`${prefix}/`)) {
    return pathname.slice(prefix.length) || "/";
  }
  return pathname;
}

export function resolveRoute(pathname: string) {
  const normalizedPath = stripBase(pathname).replace(/\/?$/, "/");
  const prefix = normalizedPath.split("/")[1];
  const language = prefix === "ko" || prefix === "zh" ? prefix : "en";
  const path = language === "en" ? normalizedPath : normalizedPath.slice(3);
  const found = pagePaths.includes(path);

  // Preserve the home fallback, but do not advertise unknown URLs for indexing.
  return { language, path: found ? path : "/", found } as const;
}
