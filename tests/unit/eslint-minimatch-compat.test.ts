import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";

const rootRequire = createRequire(import.meta.url);

describe("ESLint plugin minimatch compatibility", () => {
  test("TypeScript parser resolves the named minimatch API", () => {
    const parserRequire = createRequire(rootRequire.resolve("@typescript-eslint/typescript-estree"));
    const { minimatch } = parserRequire("minimatch");
    expect(minimatch("src/view.tsx", "src/**/*.tsx")).toBe(true);
    expect(minimatch("src/view.js", "src/**/*.tsx")).toBe(false);
  });

  test.each([
    "eslint",
    "eslint-plugin-import",
    "eslint-plugin-jsx-a11y",
    "eslint-plugin-react",
  ])("%s resolves a callable minimatch API", (plugin) => {
    const pluginRequire = createRequire(
      rootRequire.resolve(`${plugin}/package.json`),
    );
    const minimatch = pluginRequire("minimatch") as (
      value: string,
      pattern: string,
    ) => boolean;

    expect(typeof minimatch).toBe("function");
    expect(minimatch("Button", "*")).toBe(true);
  });
});
