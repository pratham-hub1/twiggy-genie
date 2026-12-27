// The build compiles the same Express app used by npm start. Do not import
// server/main here: it opens a listener and starts local maintenance timers.
import { hostedConfig } from "../dist/server/hosting.js";
import { app } from "../dist/server/app.js";

Object.assign(process.env, hostedConfig(process.env));
export default app;
