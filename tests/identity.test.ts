import { test, expect } from "vitest";
import request from "supertest";
import { app } from "../server/app.js";
const http = request(app),
  profile = { city: "Bengaluru", diet: "veg", allergens: [], budget: 500 };
test("signup, protected profile, coordinates expire with address, login and bearer separation", async () => {
  const credentials = {
    email: crypto.randomUUID() + "@example.org",
    password: "correct-test-123",
  };
  const agent = request.agent(app);
  await http.get("/api/profile").expect(401);
  await agent
    .post("/api/auth/signup")
    .send({ ...credentials, ...profile, address: "One" })
    .expect(201);
  await agent
    .patch("/api/profile")
    .send({ coordinates: { lat: 91, lng: 33 } })
    .expect(400);
  await agent
    .patch("/api/profile")
    .send({
      coordinates: { lat: 20, lng: 70 },
      allergens: ["egg"],
      budget: 301,
      diet: "jain",
    })
    .expect(200);
  expect((await agent.get("/api/profile")).body).toMatchObject({
    coordinates: { lat: 20, lng: 70 },
    diet: "jain",
    budget: 301,
    allergens: ["egg"],
  });
  await agent
    .patch("/api/profile")
    .send({ address: "Two", city: "Delhi" })
    .expect(200);
  await http
    .post("/api/auth/login")
    .send({ ...credentials, password: "incorrect-pass" })
    .expect(401);
  const login = request.agent(app);
  await login.post("/api/auth/login").send(credentials).expect(200);
  expect((await login.get("/api/profile")).body).toMatchObject({
    address: "Two",
    coordinates: null,
    city: "Delhi",
  });
  const { token } = (
    await login.post("/api/auth/mcp-token").send({}).expect(200)
  ).body;
  await http
    .get("/api/profile")
    .set("Cookie", "session=" + token)
    .expect(401);
  const { authenticateBearer, authenticateWebSession } =
    await import("../server/identity/service.js");
  const b = await authenticateBearer(token);
  expect(b?.owner).toBeTruthy();
  expect(await authenticateWebSession(token)).toBeUndefined();
  expect(await authenticateBearer("bad")).toBeUndefined();
  expect(
    (
      await authenticateBearer(
        (await agent.post("/api/auth/mcp-token").send({})).body.token,
      )
    )?.owner,
  ).toEqual(b?.owner);
});
test("identical payloads create independent users and all published diets work", async () => {
  const owners = new Set();
  for (const diet of ["veg", "veg", "nonveg", "jain", "eggetarian"]) {
    const { body } = await http
      .post("/api/eval/token")
      .send({ ...profile, diet })
      .expect(200);
    expect(Object.keys(body)).toEqual(["token"]);
    const { authenticateBearer } =
      await import("../server/identity/service.js");
    owners.add((await authenticateBearer(body.token))!.owner);
    await http
      .post("/api/auth/mcp-token")
      .set("Authorization", "Bearer " + body.token)
      .send({})
      .expect(401);
  }
  expect(owners.size).toBe(5);
  await http
    .post("/api/eval/token")
    .send({ ...profile, owner: "fake" })
    .expect(400);
});
