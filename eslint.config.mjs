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

// Warnings never fail a lint run, so every accessibility rule is raised to an error while keeping
// the options eslint-config-next already chose, such as treating next/image as an img element.
const a11yRules = Object.fromEntries(
  Object.keys(jsxA11y.rules).map((rule) => {
    const name = `jsx-a11y/${rule}`;
    const inherited = nextBase.rules?.[name];
    return [
      name,
      Array.isArray(inherited) ? ["error", ...inherited.slice(1)] : "error",
    ];
  }),
);

// Two rules about one thing, and the maintained one is configured rather than the deprecated one.
//
// `jsx-a11y/label-has-for` is deprecated upstream and its successor is `label-has-associated-control`,
// but every rule in the plugin is on here, so both were arriving at every label. The pair is settled in
// one place rather than in the markup: the deprecated rule is switched off and its successor is asked
// for **both** halves — a `for` naming the control and the control nested inside the label — which is
// exactly what the deprecated rule's own default asked for, so nothing is given up and the successor
// adds a check the other never made, that the label has text a screen reader can read.
//
// What the successor can also be told is what this repository's controls are called. It reads JSX, so a
// component that renders an `<input>` is not an `<input>` to it, and without `controlComponents` a label
// wrapping the design system's own field looks like a label wrapping nothing — which would leave the
// only choices a literal `<input>` with the primitive's classes copied onto it, or a weaker rule.
const labelRules = {
  "jsx-a11y/label-has-for": "off",
  "jsx-a11y/label-has-associated-control": [
    "error",
    { assert: "both", controlComponents: ["Input"] },
  ],
};

const lintedFiles = "**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}";

// Layers may import from the layers below them and never from the ones above, so business
// logic cannot leak into route handlers or UI and data access cannot depend on either.
//
// lib and config are both foundations, so each names the other: the documented rule is that neither
// imports anything else in src/, and a zone that policed every layer above them while leaving the
// edge between them open would enforce most of a sentence.
const layers = [
  {
    folder: "lib",
    above: ["config", "validation", "db", "services", "components", "app"],
  },
  {
    folder: "config",
    above: ["lib", "validation", "db", "services", "components", "app"],
  },
  {
    folder: "validation",
    above: ["db", "services", "components", "app"],
  },
  {
    folder: "db",
    above: ["services", "components", "app"],
  },
  {
    folder: "services",
    above: ["components", "app"],
  },
  {
    folder: "components",
    above: ["app"],
  },
];

const layerBoundaries = layers
  .map((layer) => ({
    name: `slotsync/import-boundaries/${layer.folder}`,
    files: [`src/${layer.folder}/**/*.{ts,tsx}`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              // The bare root too, or "@/db" walks straight past a "@/db/*" pattern.
              group: layer.above.flatMap((name) => [
                `@/${name}`,
                `@/${name}/*`,
              ]),
              message: `src/${layer.folder} must not import from the layers above it.`,
            },
          ],
        },
      ],
    },
  }))
  .flat();

const eslintConfig = defineConfig([
  globalIgnores([
    // Overrides the default ignores of eslint-config-next.
    ".next/**",
    "out/**",
    "build/**",
    "dist/**",
    "coverage/**",
    "drizzle/**",
    "node_modules/**",
    "next-env.d.ts",
    "load-tests/k6-*.js",
  ]),
  ...nextVitals,
  ...nextTs,
  {
    name: "slotsync/accessibility",
    files: [lintedFiles],
    plugins: { "jsx-a11y": jsxA11y },
    rules: {
      ...jsxA11y.flatConfigs.recommended.rules,
      ...a11yRules,
      ...labelRules,
    },
  },
  ...layerBoundaries,
  // An action authorizes, validates, delegates and revalidates; the queries stay below it.
  {
    name: "slotsync/server-actions",
    files: ["src/app/**/actions/*.ts", "src/app/**/actions/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/db", "@/db/*"],
              message:
                "A server action reaches the database through the service layer, never directly.",
            },
          ],
        },
      ],
    },
  },
  // CommonJS is the mechanism here: the hooks load TypeScript through require, not import.
  {
    name: "slotsync/tests",
    files: ["tests/**/*.cjs", "demo-tests/**/*.cjs", "load-tests/**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  // Must stay last so it can switch off rules that fight the Prettier output.
  prettierConfig,
]);

export default eslintConfig;
