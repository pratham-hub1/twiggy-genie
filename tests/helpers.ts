import request from "supertest";
import { app } from "../server/app.js";
import { authenticateBearer } from "../server/identity/service.js";
export const base = {
  diet: "veg",
  city: "Bengaluru",
  budget: 500,
  allergens: [],
};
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
