import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";

export function createDatabaseClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

let shared: PrismaClient | undefined;

/** The process-wide client, from DATABASE_URL (one connection pool per process). */
export function database(): PrismaClient {
  if (shared === undefined) {
    const url = process.env["DATABASE_URL"];
    if (url === undefined || url === "") {
      throw new Error("DATABASE_URL is not set: it must name the application's database role.");
    }
    shared = createDatabaseClient(url);
  }
  return shared;
}
