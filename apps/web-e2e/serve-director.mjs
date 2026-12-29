import { createServer } from 'vite';

// Exercise the real app without dev-server reloads during multi-step submissions.
const server = await createServer({
  configFile: 'apps/web/vite.config.ts',
  server: { host: '127.0.0.1', port: 7202, strictPort: true, hmr: false, watch: null },
});
await server.listen();

const shutdown = () => { void server.close().finally(() => process.exit(0)); };
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
