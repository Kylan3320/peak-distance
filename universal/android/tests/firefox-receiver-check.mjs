// ANDROID_HOME and one adb-connected device are required. Optional suites: --agent, --attachments.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) throw Error('Set ANDROID_HOME to the Android SDK directory.');
const provider = process.argv.includes('--agent');
const attachments = process.argv.includes('--attachments');
const entry = attachments ? 'AttachmentStoreCheck' : provider ? 'AgentHttpCheck' : 'FirefoxReceiverCheck';
const targets = attachments ? ['ChatFiles','LibraryFiles','AttachmentProvider'] : [provider ? 'AgentHttp' : 'FirefoxCommandServer'];
const project = fileURLToPath(new URL('../', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'pd-receiver-'));
const platform = join(sdk, 'platforms', 'android-35', 'android.jar');
const adb = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const device = process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : [];
const remote = '/data/local/tmp/pd-receiver-' + randomUUID() + '.jar';
const run = (exe, args) => execFileSync(exe, args, { stdio: 'inherit', windowsHide: true });
try {
  run('javac', ['--release', '8', '-encoding', 'UTF-8', '-classpath', platform, '-d', work,
    ...targets.map(name => join(project, 'app/src/main/java/io/peakdistance/mobile', name + '.java')),
    join(project, 'tests/native', entry + '.java')]);
  const classes = resolve(work, 'io/peakdistance/mobile');
  const jar = join(work, 'check.jar');
  run('java', ['-cp', join(sdk, 'build-tools/35.0.0/lib/d8.jar'), 'com.android.tools.r8.D8',
    '--min-api', '26', '--lib', platform, '--output', jar, ...readdirSync(classes).map(file => join(classes, file))]);
  run(adb, [...device, 'push', jar, remote]);
  try {
    run(adb, [...device, 'shell', 'chmod', '0444', remote]);
    run(adb, [...device, 'shell', 'CLASSPATH=' + remote, 'app_process', '/system/bin',
      'io.peakdistance.mobile.' + entry]);
  } finally {
    run(adb, [...device, 'shell', 'rm', remote]);
  }
} finally {
  rmSync(work, { recursive: true });
}
