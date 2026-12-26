// Generate the exact mobile runtime inventory. Paths are relative to the site root.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const index = join(root, 'mobile/resources.json');
const hash = value => createHash('sha256').update(value).digest('hex');
const mime = {
  glb: 'model/gltf-binary', mp3: 'audio/mpeg', webp: 'image/webp', png: 'image/png', ttf: 'font/ttf',
  js: 'text/javascript', css: 'text/css', json: 'application/json', html: 'text/html',
  webmanifest: 'application/manifest+json',
};

function* walk(dir) {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (d.name.startsWith('.') || d.name === 'node_modules') continue;
    const path = join(dir, d.name);
    if (d.isDirectory()) yield* walk(path);
    else if (d.isFile()) yield relative(root, path).replaceAll('\\', '/');
  }
}

export function buildManifest() {
  const paths = ['index.html', 'app.webmanifest', 'assets/models/0249.fly.json', 'assets/models/0250.fly.json'];
  for (const dir of ['src', 'dex', 'vault', 'vendor/three', 'mobile', 'install',
                     'assets/fonts', 'assets/rank', 'assets/boot', 'assets/data']) {
    for (const path of walk(join(root, dir))) {
      if (path !== 'mobile/resources.json' && path !== 'install/phone.png' && Object.hasOwn(mime, path.split('.').pop())) paths.push(path);
    }
  }
  const files = paths.sort().map(path => {
    const type = mime[path.split('.').pop()];
    const url = '/' + path.replace(/(^|\/)index\.html$/, '$1');
    let bytes = readFileSync(join(root, path));
    if (/^text\/|json$/.test(type)) bytes = Buffer.from(bytes.toString().replace(/\r\n/g, '\n'));
    return { url, size: bytes.byteLength, hash: hash(bytes), type };
  });
  const stamp = JSON.parse(readFileSync(join(root, '__site_stamp.json'), 'utf8')).stamp;
  const total = files.reduce((n, f) => n + f.size, 0);
  const version = hash(JSON.stringify({ stamp, files })).slice(0, 16);
  return { schema: 1, version, stamp, total, files };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = buildManifest();
  writeFileSync(index, JSON.stringify(manifest) + '\n');
  console.log('Mobile bundle', manifest.version, manifest.files.length, 'files', manifest.total, 'bytes');
}
