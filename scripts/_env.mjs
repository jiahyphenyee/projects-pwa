// .env.local for the scripts, which run under plain Node rather than Next. Imported first, before
// any module that reads its settings when loaded (lib/database.mjs reads DATA_SOURCE then).
try { process.loadEnvFile('.env.local'); } catch {}
