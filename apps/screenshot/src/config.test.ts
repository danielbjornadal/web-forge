import { ConfigError } from "@forge/config";
import { expect, it } from "vitest";
import { loadScreenshotConfig } from "./config";

const base = {
  SCREENSHOT_TOKEN: "a-test-token-that-is-long-enough-1234",
  SCREENSHOT_ALLOWED_PREFIXES: "http://preview.localhost:3200/_preview/",
};

it.each([
  { NODE_ENV: "production", noSandbox: "true", breakGlass: undefined, accepted: false },
  { NODE_ENV: "production", noSandbox: "true", breakGlass: "true", accepted: true },
  { NODE_ENV: "production", noSandbox: "false", breakGlass: undefined, accepted: true },
  { NODE_ENV: "development", noSandbox: "true", breakGlass: undefined, accepted: true },
])(
  "NODE_ENV=$NODE_ENV with no sandbox $noSandbox and break-glass $breakGlass: accepted $accepted",
  ({ NODE_ENV, noSandbox, breakGlass, accepted }) => {
    const load = () =>
      loadScreenshotConfig({
        ...base,
        NODE_ENV,
        SCREENSHOT_CHROMIUM_NO_SANDBOX: noSandbox,
        SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION: breakGlass,
      });
    if (accepted) expect(load).not.toThrow();
    else expect(load).toThrow(ConfigError);
  },
);
