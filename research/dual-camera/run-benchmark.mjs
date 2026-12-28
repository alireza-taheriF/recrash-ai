import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "error",
});

try {
  const mod = await server.ssrLoadModule("/research/dual-camera/benchmark.ts");
  const report = mod.runDualCameraBenchmark();
  console.log(JSON.stringify(report, null, 2));
} finally {
  await server.close();
}
