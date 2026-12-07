// Local browser fixture only. Uses a filesystem storage double, never cloud media.
import './setup.env';
import { mkdtemp, mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spaceStorage } from '../src/lib/space-storage';
import { prisma } from '../src/lib/prisma';
import app from '../src/server';

async function main() {
  process.env.YOUR_SPACE_ENABLED = 'true';
  const directory = await mkdtemp(path.join(os.tmpdir(), 'checkmate-space-browser-media-'));
  function file(key: string) {
    const result = path.resolve(directory, key);
    if (!result.startsWith(directory + path.sep)) throw new Error('Invalid test key');
    return result;
  }
  spaceStorage.ready = async () => true;
  spaceStorage.put = async (key, data) => {
    const target = file(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  };
  spaceStorage.get = async (key) => readFile(file(key));
  spaceStorage.remove = async (key) => {
    await unlink(file(key)).catch(() => {});
  };
  for (const [firebaseUid, firstName] of [
    ['demo_space_browser_owner', 'Alex'],
    ['demo_space_browser_visitor', 'Robin'],
  ]) {
    const user = await prisma.user.upsert({
      where: { firebaseUid },
      update: {},
      create: {
        firebaseUid,
        email: firebaseUid + '@example.test',
        firstName,
        lastName: 'Fixture',
        dateOfBirth: new Date('1990-01-01'),
        gender: 'OTHER',
        location: 'Test city',
        lookingFor: 'FRIENDSHIP',
        bio: 'A collector of small moments. Music, late-night conversations, and the people who make life interesting.',
        profilePictures: [],
        profileVideos: [],
        interests: [],
      },
    });
    if (firstName === 'Alex')
      await prisma.userPreference.upsert({
        where: { userId: user.id },
        update: {},
        create: {
          userId: user.id,
          dealBreakers: [],
          mustHaves: [],
          showAge: false,
          showDistance: false,
        },
      });
  }
  app.listen(5003, '127.0.0.1', () =>
    console.log(
      'Space browser fixture listening on 5003; local test database and storage double only'
    )
  );
}
main().catch(() => {
  console.error('Space browser fixture startup failed');
  process.exitCode = 1;
});
