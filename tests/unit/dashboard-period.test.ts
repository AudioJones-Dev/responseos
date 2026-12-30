import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";

// Start Node in each server time zone so Intl picks up the actual process default.
test.each(["America/New_York", "UTC"])("dashboard sample month in %s", (TZ) => {
  const output = execFileSync(process.execPath, ["-r", "tsx/cjs", "-e", `
    global.React = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");
    (async () => {
      for (const page of [
        "./app/(client)/client/dashboard/page.tsx",
        "./app/(demo)/demo/client-dashboard/page.tsx",
      ]) {
        const html = renderToStaticMarkup(await require(page).default());
        console.log(html.includes("May 1-31, 2026"));
      }
    })();
  `], {
    encoding: "utf8",
    env: {
      ...process.env,
      TZ,
      DATABASE_URL: "",
      CLERK_SECRET_KEY: "",
      RESPONSEOS_DEV_SESSION: "client_viewer@org_mock_1",
    },
  });
  expect(output.trim().split(/\r?\n/)).toEqual(["true", "true"]);
});
