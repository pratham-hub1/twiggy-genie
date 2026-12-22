import {
  pgTable,
  uuid,
  text,
  jsonb,
  timestamp,
  bigint,
} from "drizzle-orm/pg-core";
import type { Profile } from "../values.js";
export const accounts = pgTable("accounts", {
  owner: uuid().primaryKey().defaultRandom(),
  email: text().unique(),
  password: text(),
  profile: jsonb().$type<Profile>().notNull(),
  destinationRevision: bigint("destination_revision", { mode: "bigint" })
    .notNull()
    .default(0n),
});
export const credentials = pgTable("credentials", {
  digest: text().primaryKey(),
  owner: uuid()
    .notNull()
    .references(() => accounts.owner),
  kind: text().notNull(),
  expires: timestamp({ withTimezone: true }).notNull(),
});
