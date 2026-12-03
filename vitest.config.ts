import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "shared", include: ["shared/test/**/*.test.ts"] } },
      { test: { name: "ai-service", include: ["ai-service/test/**/*.test.ts"] } },
      { test: { name: "rules", include: ["rules-test/**/*.test.ts"], testTimeout: 20000 } },
    ],
  },
});
