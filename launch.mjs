import { createServer } from 'vite';
import { exec } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PORT = 5175;
const HOST = '127.0.0.1';

function openBrowser(url) {
  if (process.env.NO_OPEN === '1') return;
  exec(`start "" "${url}"`, { windowsHide: true }, (err) => {
    if (err) {
      console.error('自动打开浏览器失败，请手动访问:', url);
    }
  });
}

function probeExistingServer(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 800 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (body.length < 4096) body += chunk;
      });
      res.on('end', () => {
        resolve(res.statusCode === 200 && body.includes('置身水中'));
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });

    req.on('error', () => {
      resolve(false);
    });
  });
}

async function main() {
  const defaultUrl = `http://${HOST}:${DEFAULT_PORT}/`;

  if (await probeExistingServer(defaultUrl)) {
    console.log(`[置身水中] 检测到服务已在运行，正在打开浏览器: ${defaultUrl}`);
    openBrowser(defaultUrl);
    return;
  }

  const server = await createServer({
    root: __dirname,
    server: {
      host: HOST,
      port: DEFAULT_PORT,
      strictPort: false,
      open: false,
    },
  });

  await server.listen();
  const addr = server.httpServer?.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : DEFAULT_PORT;
  const url = `http://${HOST}:${boundPort}/`;

  console.log('');
  console.log(`  置身水中 已启动：${url}`);
  console.log('  使用期间请保持此窗口打开，关闭此窗口即可停止服务。');
  console.log('');

  openBrowser(url);
}

main().catch((err) => {
  console.error('[置身水中] 启动失败:', err);
  process.exit(1);
});
