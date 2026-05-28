import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettierConfig from "eslint-config-prettier";

// eslint-config-next registers jsx-a11y but only turns on six of its rules, all as warnings.
const nextBase = nextVitals.find((entry) => entry.plugins?.["jsx-a11y"]);

if (!nextBase?.plugins?.["jsx-a11y"]?.rules) {
  throw new Error(
    "eslint-config-next stopped exposing the jsx-a11y plugin; pin it as a direct dependency",
  );
}

const jsxA11y = nextBase.plugins["jsx-a11y"];

