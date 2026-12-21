import { migrate, pool } from "./client.js";
try {
  await migrate();
} finally {
  await pool.end();
}
