// Lets Node's built-in test runner resolve the app's "@/..." imports without extra packages.
import { registerHooks } from "node:module";
const src = new URL("../src/", import.meta.url);
registerHooks({ resolve: (specifier, context, next) => next(specifier.startsWith("@/") ? new URL(`${specifier.slice(2)}.ts`, src).href : specifier, context) });
