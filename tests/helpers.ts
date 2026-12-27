import request from "supertest";
import { expect, onTestFinished } from "vitest";
import { app } from "../server/app.js";
import { authenticateBearer } from "../server/identity/service.js";
export const base = {
  diet: "veg" as const,
  city: "Bengaluru" as const,
  budget: 500,
  allergens: [],
};

// Observe the serialized SDK requests without retaining credentials or changing responses.
export function observeMcp(endpoint: string) {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const send = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = send;
  });
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === endpoint && init?.method === "POST") {
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")?.startsWith("Bearer ")).toBe(true);
      for (const key of ["cookie", "x-genie-version", "x-genie-revisions"])
        expect(headers.has(key)).toBe(false);
      const message = JSON.parse(String(init.body));
      if (message.method === "tools/call")
        calls.push({
          name: message.params.name,
          arguments: message.params.arguments,
        });
    }
    return send(input, init);
  };
  return calls;
}
export async function user(overrides = {}) {
  const { body } = await request(app)
    .post("/api/eval/token")
    .send({ ...base, ...overrides })
    .expect(200);
  return (await authenticateBearer(body.token))!;
}
export async function account() {
  const agent = request.agent(app);
  await agent
    .post("/api/auth/signup")
    .send({
      ...base,
      email: crypto.randomUUID() + "@example.org",
      password: "secret-pass-123",
      address: "Lake View",
    })
    .expect(201);
  const { body } = await agent.post("/api/auth/mcp-token").send({}).expect(200);
  return {
    agent,
    token: body.token,
    p: (await authenticateBearer(body.token))!,
  };
}
