import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const PART_ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;

function devSavePartPlugin(): Plugin {
  return {
    name: 'dev-save-part',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/save-part', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const body = JSON.parse(raw) as Record<string, unknown>;
            const rawId =
              typeof body.partId === 'string'
                ? body.partId
                : typeof body.id === 'string'
                  ? body.id
                  : '';
            const partId = rawId.trim();
            if (!PART_ID_PATTERN.test(partId)) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  ok: false,
                  error: 'Invalid partId (use 1-80 chars of a-z, A-Z, 0-9, _, -)',
                }),
              );
              return;
            }

            const dir = path.resolve(process.cwd(), 'src/parts/custom');
            fs.mkdirSync(dir, { recursive: true });
            const fileName = `${partId}.json`;
            const filePath = path.join(dir, fileName);
            const payload = { ...body, id: partId };
            delete (payload as { partId?: unknown }).partId;
            fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                ok: true,
                partId,
                filePath: `src/parts/custom/${fileName}`,
              }),
            );
          } catch (err) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : 'Failed to save part JSON',
              }),
            );
          }
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), devSavePartPlugin()],
});
