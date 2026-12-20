import { defineConfig, mergeConfig } from "vite";
import { remoteDevConsolePlugin } from "./scripts/remote-dev-console-plugin";
import baseConfig from "./vite.config";

// `npm run dev:host:remote`: the normal dev server plus the remote dev console, which
// sends another device's console to this terminal and remote-dev-console.log.
export default mergeConfig(
  baseConfig,
  defineConfig({ plugins: [remoteDevConsolePlugin()] }),
);
