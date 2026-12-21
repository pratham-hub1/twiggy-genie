import { Router } from "express";
import { z } from "zod";
import { web } from "../identity/routes.js";
import { origin } from "../values.js";
import { readReview, recordApproval } from "./service.js";
export const approval = Router();
approval.get("/:id", async (req, res) =>
  res.json(await readReview(await web(req), req.params.id)),
);
approval.post("/:id", async (req, res) => {
  if (req.headers.origin !== origin) return res.sendStatus(403);
  z.strictObject({ approve: z.literal(true) }).parse(req.body);
  res.json(await recordApproval(await web(req), req.params.id, "page"));
});
