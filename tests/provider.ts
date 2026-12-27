import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";

export function stream(
  action: unknown,
  done = true,
  usage: unknown = {
    prompt_tokens: 12,
    completion_tokens: 8,
    total_tokens: 20,
  },
) {
  const args = typeof action === "string" ? action : JSON.stringify(action);
  const part = (name: string, fragment: string) =>
    "data: " +
    JSON.stringify({
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [{ index: 0, function: { name, arguments: fragment } }],
          },
        },
      ],
    }) +
    "\n\n";
  return (
    part("twiggy_decision", args.slice(0, 4)) +
    part("", args.slice(4)) +
    "data: " +
    JSON.stringify({ choices: [], usage }) +
    "\n\n" +
    (done ? "data: [DONE]\n\n" : "")
  );
}

export async function scripted(
  response: (input: any, index: number) => string,
) {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const i = requests.push(raw) - 1;
    try {
      const input = JSON.parse(JSON.parse(raw).messages[1].content);
      const body = response(input, i);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(body);
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  vi.stubEnv(
    "GENIE_ENDPOINT",
    "http://127.0.0.1:" + (server.address() as AddressInfo).port,
  )
    .stubEnv("GENIE_PROVIDER", "openai-compatible")
    .stubEnv("GENIE_MODEL", "scripted")
    .stubEnv("GENIE_API_KEY", "fixture-secret");
  return {
    requests,
    close() {
      server.close();
      vi.unstubAllEnvs();
    },
  };
}

export function discoveryReplay(id: "B" | "D" | "AB" | "G") {
  return JSON.parse(
    readFileSync("tests/fixtures/discovery-inputs.json", "utf8"),
  )[id];
}
