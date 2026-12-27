import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { tools, type ToolName } from "../mcp/tools.js";
import { issue, revoke } from "../identity/service.js";
import { Problem } from "../values.js";
import { TurnBudget } from "./decisions.js";
export type Emit = (row: Record<string, unknown>) => void;
export async function connect(
  owner: string,
  emit: Emit,
  budget = new TurnBudget(),
) {
  const token = await issue(owner, "bearer");
  const client = new Client({ name: "twiggy-genie", version: "1" });
  const url = new URL(
    process.env.MCP_INTERNAL_URL ||
      "http://127.0.0.1:" + (process.env.PORT || 3000) + "/mcp",
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: {
          headers: { Authorization: "Bearer " + token },
          redirect: "error",
        },
      }),
    );
  } catch (e) {
    await revoke(token);
    throw e;
  }
  return {
    async call<N extends ToolName>(
      name: N,
      args: Record<string, unknown> = {},
      signal?: AbortSignal,
    ) {
      budget.mcp();
      emit({ type: "tool", name });
      const raw = await client.callTool({ name, arguments: args }, undefined, {
        signal,
        timeout: 30000,
      });
      const result = tools[name].output.parse(raw.structuredContent);
      if (!result.ok)
        throw new Problem(result.error.code, result.error.details);
      if (raw.isError) throw Error("Inconsistent tool response");
      return result.data as Extract<
        ReturnType<(typeof tools)[N]["output"]["parse"]>,
        { ok: true }
      >["data"];
    },
    async close() {
      try {
        await client.close();
      } finally {
        await revoke(token);
      }
    },
  };
}
export type Call = Awaited<ReturnType<typeof connect>>["call"];
