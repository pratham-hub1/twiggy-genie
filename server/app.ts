import "dotenv/config";
import express, { type ErrorRequestHandler } from "express";
import cookies from "cookie-parser";
import { ZodError } from "zod";
import { Problem, origin } from "./values.js";
import { identity } from "./identity/routes.js";
export const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  if (req.headers.origin && req.headers.origin !== origin)
    return res.sendStatus(403);
  next();
});
app.use(express.json({ limit: "64kb" }), cookies());
app.use("/api", identity);
import { approval } from "./checkout/approval.js";
app.use("/api/approval", approval);
import { commerce, mcp } from "./mcp/endpoint.js";
app.use("/api/commerce", commerce);
app.use("/mcp", mcp);
import { chat } from "./genie/chat.js";
app.use("/api/chat", chat);
import { orders } from "./orders/routes.js";
app.use("/api/orders", orders);
app.get("/api/mode", (_req, res) =>
  res.json({ mode: process.env.GENIE_PROVIDER || "offline" }),
);
app.get(["/approve/:id","/safety/:id"], (_req, res) =>
  res.sendFile("dist/web/index.html", { root: process.cwd() }),
);
app.use(express.static("dist/web"));
const errors: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status =
    err instanceof Problem
      ? err.status
      : err instanceof ZodError || err.status === 400
        ? 400
        : err.status === 413
          ? 413
          : 500;
  res.status(status).json({
    error:
      err instanceof Problem
        ? err.code
        : status === 500
          ? "INTERNAL_ERROR"
          : "INVALID_ARGUMENT",
  });
};
app.use(errors);
