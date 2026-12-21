import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { Router } from "express";
import { tools, definitions, type ToolName } from "./tools.js";
import { authenticateBearer } from "../identity/service.js";
import { web } from "../identity/routes.js";
export const commerce = Router();
commerce.post("/:tool", async (req, res) => {
  const principal = await web(req);
  if (!Object.hasOwn(tools, req.params.tool)) return res.sendStatus(404);
  const result = await tools[req.params.tool as ToolName].execute(
    principal,
    req.body,
  );
  res.status(result.ok ? 200 : 400).json(result);
});
export const mcp = Router();
mcp.all("/", async (req, res) => {
  const p = await authenticateBearer(
    /^Bearer ([\w-]+)$/i.exec(req.headers.authorization ?? "")?.[1],
  );
  if (!p) return res.set("WWW-Authenticate", "Bearer").sendStatus(401);
  if (req.method !== "POST") return res.set("Allow", "POST").sendStatus(405);
  const server = new Server(
    { name: "twiggy", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: definitions,
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (!Object.hasOwn(tools, params.name))
      throw new McpError(ErrorCode.MethodNotFound, "Unknown tool");
    try {
      const result = await tools[params.name as ToolName].execute(
        p,
        params.arguments ?? {},
      );
      return {
        structuredContent: result,
        content: [{ type: "text", text: JSON.stringify(result) }],
        isError: !result.ok,
      };
    } catch {
      throw new McpError(ErrorCode.InternalError, "Commerce request failed");
    }
  });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.once("close", () => {
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
