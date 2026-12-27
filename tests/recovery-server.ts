// Isolated HTTP + MCP host for the process-loss test. No simulator or provider.
import { app } from "../server/app.js";
import { cleanupOperations } from "../server/cart/operations.js";

const url = new URL(process.env.DATABASE_URL!);
if (
  !process.send ||
  !url.pathname.endsWith("_test") ||
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  process.env.GENIE_PROVIDER !== "offline"
)
  throw Error("Loopback test host only");
await cleanupOperations();
if (process.argv[2] === "interrupt") {
  const transport = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await transport(input, init);
    if (
      typeof init?.body === "string" &&
      JSON.parse(init.body).params?.name === "update_cart"
    ) {
      // Commerce has replied. The chat caller never receives its result.
      await response.text();
      process.exit(71);
    }
    return response;
  };
}
const server = app.listen(0, "127.0.0.1", () => {
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("Missing loopback port");
  const base = "http://127.0.0.1:" + addr.port;
  process.env.MCP_INTERNAL_URL = base + "/mcp";
  process.send!(base);
});
process.on("disconnect", () => process.exit(0));
