import { Router, type Request } from "express";
import { hash, verify } from "@node-rs/argon2";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { accounts } from "../db/schema.js";
import { Problem, evaluation, profile, origin } from "../values.js";
import {
  issue,
  edit,
  authenticateWebSession,
  lockProfile,
  revoke,
} from "./service.js";
const login = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(10).max(256),
});
export const identity = Router();
export async function web(req: Request) {
  const principal = await authenticateWebSession(req.cookies.session);
  if (!principal) throw new Problem("UNAUTHORIZED", undefined, 401);
  return principal;
}
identity.post("/eval/token", async (req, res) => {
  const data = evaluation.parse(req.body);
  const token = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(accounts)
      .values({ profile: { ...data, address: "", coordinates: null } })
      .returning();
    return issue(user.owner, "bearer", tx);
  });
  res.json({ token });
});
for (const signup of [true, false]) {
  identity.post(signup ? "/auth/signup" : "/auth/login", async (req, res) => {
    let owner: string;
    if (signup) {
      const { email, password, ...data } = profile
        .extend(login.shape)
        .parse(req.body);
      const [user] = await db
        .insert(accounts)
        .values({
          email,
          password: await hash(password, {
            memoryCost: 19456,
            timeCost: 2,
            parallelism: 1,
          }),
          profile: { coordinates: null, ...data },
        })
        .onConflictDoNothing()
        .returning();
      if (!user) throw new Problem("EMAIL_IN_USE", undefined, 409);
      owner = user.owner;
    } else {
      const { email, password } = login.parse(req.body);
      const [user] = await db
        .select()
        .from(accounts)
        .where(eq(accounts.email, email));
      if (!user?.password || !(await verify(user.password, password)))
        throw new Problem("INVALID_LOGIN", undefined, 401);
      owner = user.owner;
    }
    res
      .cookie("session", await issue(owner, "web"), {
        httpOnly: true,
        sameSite: "strict",
        secure: origin.startsWith("https:"),
        maxAge: 86400000,
      })
      .status(signup ? 201 : 200)
      .json({ ok: true });
  });
}
identity.post("/auth/logout", async (req, res) => {
  await web(req);
  await revoke(req.cookies.session);
  res.clearCookie("session").json({ ok: true });
});
identity.post("/auth/mcp-token", async (req, res) =>
  res.json({ token: await issue((await web(req)).owner, "bearer") }),
);
identity.get("/profile", async (req, res) => {
  const user = await web(req);
  res.json(await db.transaction((tx) => lockProfile(tx, user.owner)));
});
identity.patch("/profile", async (req, res) =>
  res.json(
    await edit((await web(req)).owner, profile.partial().parse(req.body)),
  ),
);
