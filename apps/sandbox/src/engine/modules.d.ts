/** React's legacy static server build, which needs no host API (see prelude.ts). */
declare module "forge:react-dom-server-legacy" {
  export { renderToStaticMarkup } from "react-dom/server";
}
