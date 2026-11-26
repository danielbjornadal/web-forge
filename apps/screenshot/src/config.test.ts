import { ConfigError } from "@forge/config";
import { expect, it } from "vitest";
import { loadScreenshotConfig } from "./config";

const token = "a-test-token-that-is-long-enough-1234";
const exampleToken = "dev-screenshot-token-change-me-0123456789";

it.each([
  { NODE_ENV: "production", noSandbox: "true", breakGlass: undefined, token, accepted: false },
  { NODE_ENV: "production", noSandbox: "true", breakGlass: "true", token, accepted: true },
  { NODE_ENV: "production", noSandbox: "false", breakGlass: undefined, token, accepted: true },
  { NODE_ENV: "development", noSandbox: "true", breakGlass: undefined, token, accepted: true },
  {
    NODE_ENV: "production",
    noSandbox: "false",
    breakGlass: undefined,
    token: exampleToken,
    accepted: false,
  },
  {
    NODE_ENV: "development",
    noSandbox: "false",
    breakGlass: undefined,
    token: exampleToken,
    accepted: true,
  },
])(
  "NODE_ENV=$NODE_ENV with no sandbox $noSandbox, break-glass $breakGlass and token $token: accepted $accepted",
  ({ NODE_ENV, noSandbox, breakGlass, token, accepted }) => {
    const load = () =>
      loadScreenshotConfig({
        NODE_ENV,
        SCREENSHOT_TOKEN: token,
        SCREENSHOT_ALLOWED_PREFIXES: "http://preview.localhost:3200/_preview/",
        SCREENSHOT_CHROMIUM_NO_SANDBOX: noSandbox,
        SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION: breakGlass,
      });
    if (accepted) expect(load).not.toThrow();
    else expect(load).toThrow(ConfigError);
  },
);
