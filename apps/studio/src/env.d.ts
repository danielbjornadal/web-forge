interface ImportMetaEnv {
  /** Address of a live site, with `{previewToken}` and `{slug}` filled in from the site. */
  readonly VITE_SITE_URL_TEMPLATE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
