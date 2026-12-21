import { app } from "./app.js";
const port = Number(process.env.PORT || 3000);
app.listen(port, "127.0.0.1", () =>
  console.log("Twiggy Genie http://127.0.0.1:" + port),
);
import { tick } from "./orders/service.js";
async function simulate() {
  try {
    await tick();
  } catch {
    console.error("Simulator unavailable");
  }
  setTimeout(simulate, 2000).unref();
}
void simulate();
