import '../src/lib/env';
import { cert, initializeApp } from 'firebase-admin/app';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import sharp from 'sharp';
import { spaceStorage } from '../src/lib/space-storage';

async function main() {
  const json = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const account = json
    ? JSON.parse(json)
    : {
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? '')
          .replace(/^['"]|['"]$/g, '')
          .replace(/\\n/g, '\n'),
      };
  initializeApp({ credential: cert(account), projectId: account.project_id ?? account.projectId });
  if (!(await spaceStorage.ready())) throw new Error('Storage verification failed');
  const mode = process.argv[2];
  if (mode === '--read-probe') {
    const key = process.argv[3];
    if (!/^spaces\/verification\/[a-f0-9-]{36}\.webp$/.test(key ?? ''))
      throw new Error('Invalid verification key');
    const data = await spaceStorage.get(key);
    const metadata = await sharp(data).metadata();
    if (metadata.width !== 8 || metadata.height !== 8 || metadata.format !== 'webp')
      throw new Error('Persistence verification failed');
    return;
  }
  if (mode === '--roundtrip') {
    const key = `spaces/verification/${randomUUID()}.webp`;
    const bytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#336699' },
    })
      .webp()
      .toBuffer();
    try {
      await spaceStorage.put(key, bytes);
      const read = spawnSync(
        process.execPath,
        [
          path.resolve(__dirname, '../node_modules/tsx/dist/cli.mjs'),
          __filename,
          '--read-probe',
          key,
        ],
        { env: process.env, windowsHide: true, stdio: 'pipe', timeout: 30_000 }
      );
      if (read.status !== 0) throw new Error('Separate-process persistence check failed');
      const publicRead = await fetch(
        `https://storage.googleapis.com/${process.env.SPACE_STORAGE_BUCKET}/${key}`,
        { signal: AbortSignal.timeout(15_000) }
      );
      if (![401, 403].includes(publicRead.status))
        throw new Error('Anonymous object access was not denied');
      console.log(
        'PASS: private bucket, server permissions, separate-process image read, anonymous access denied.'
      );
    } finally {
      await spaceStorage.remove(key);
    }
  } else {
    console.log(
      'PASS: private bucket and server permissions verified. Run --roundtrip only in an authorized staging bucket to test persistence.'
    );
  }
}
main().catch(() => {
  // Do not print credential JSON, provider errors, or private storage metadata.
  console.error(
    'Space storage verification failed. Check server credentials, the dedicated bucket, private access settings, and object permissions.'
  );
  process.exitCode = 1;
});
