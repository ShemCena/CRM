import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const scriptRules = [
  {
    selector: 'JSXOpeningElement[name.name="script"]',
    message:
      "Raw <script> tags in React 19 / Next.js 16 components cause client render errors and are not executed. Use useEffect, an SSR cookie class, or <Script strategy=\"afterInteractive\" />.",
  },
  {
    selector:
      'JSXOpeningElement[name.name="Script"]:has(JSXAttribute[name.name="strategy"][value.value="beforeInteractive"])',
    message:
      "Next.js 16 App Router <Script strategy=\"beforeInteractive\" /> emits a literal <script> tag during React 19 client render (next/dist/client/script.js). Use useEffect, an SSR cookie class, or strategy=\"afterInteractive\".",
  },
];

const envRules = [
  {
    selector:
      "MemberExpression[object.type='MemberExpression'][object.object.name='process'][object.property.name='env'][property.name=/^(TEST_)?DATABASE_URL$/]",
    message:
      "Read DATABASE_URL / TEST_DATABASE_URL through getEnv() / safeParseEnv() in src/lib/env.ts instead of process.env directly.",
  },
  {
    selector:
      "MemberExpression[object.type='MemberExpression'][object.object.name='process'][object.property.name='env'][computed=true][property.value=/^(TEST_)?DATABASE_URL$/]",
    message:
      "Read DATABASE_URL / TEST_DATABASE_URL through getEnv() / safeParseEnv() in src/lib/env.ts instead of process.env directly.",
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.ts"],
    ignores: ["src/lib/env.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...envRules],
    },
  },
  {
    files: ["src/**/*.jsx"],
    rules: {
      "no-restricted-syntax": ["error", ...scriptRules],
    },
  },
  {
    files: ["src/**/*.tsx"],
    rules: {
      "no-restricted-syntax": ["error", ...scriptRules, ...envRules],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
