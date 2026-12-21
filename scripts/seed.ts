import { seed } from "../server/catalogue/seed.js";
import { pool } from "../server/db/client.js";
try {
  await seed();
} finally {
  await pool.end();
}
