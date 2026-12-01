import { defineConfig } from "prisma/config";

try {
  process.loadEnvFile?.();
} catch {
  // .env optionnel en environnement CI/production où les variables sont déjà injectées
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env["DIRECT_URL"] || process.env["DATABASE_URL"],
  },
});
