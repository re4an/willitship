const port = process.env.PORT || 3000;
const databaseUrl = process.env.DATABASE_URL;
const serviceKey = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;
console.log({ port, databaseUrl: Boolean(databaseUrl), serviceKey: Boolean(serviceKey) });
