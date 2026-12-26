// Generate the exact mobile runtime inventory. Paths are relative to the site root.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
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

// The production static host may return a full 200 response to a Range request.
// Publish addressable pieces so slow clients can resume even on that path.
const partDir = join(root, 'mobile', 'parts');
const blockSize = 192 * 1024;
const partPath = id => join(partDir, id + '.bin');

function describe(bytes, type, url, write, prior, payloads) {
  const digest = hash(bytes);
  const file = { url, size: bytes.length, hash: digest, type };
  if (bytes.length <= blockSize) { payloads.set(url, bytes); return file; }

  // Reuse verified, published streams across zlib versions. A different compressor
  // must not invalidate a paused download when the original bytes haven't changed.
  if (prior?.hash === digest && prior.parts?.length) {
    try {
      const chunks = prior.parts.map(({ hash: id, size }) => {
        if (!/^[a-f0-9]{64}$/.test(id) || size > blockSize) throw new Error('Invalid part');
        const part = readFileSync(partPath(id));
        if (part.length !== size || hash(part) !== id) throw new Error('Pack needs repair');
        return part;
      });
      const encoded = Buffer.concat(chunks);
      if ((prior.gzip ? gunzipSync(encoded) : encoded).equals(bytes)) {
        payloads.set(url, encoded);
        if (prior.gzip) file.gzip = true;
        return { ...file, parts: prior.parts };
      }
    } catch { /* Regenerate missing or damaged parts from the original asset. */ }
  }
  const zipped = type === 'audio/mpeg' ? bytes : gzipSync(bytes, { level: 7 });
  if (zipped.length < bytes.length * 0.95) file.gzip = true;
  const stream = file.gzip ? zipped : bytes;
  payloads.set(url, stream);
  file.parts = [];
  for (let at = 0; at < stream.length; at += blockSize) {
    const chunk = stream.subarray(at, at + blockSize);
    const id = hash(chunk);
    if (write) writeFileSync(partPath(id), chunk);
    file.parts.push({ hash: id, size: chunk.length });
  }
  return file;
}

// Concatenate the same verified streams for a low-latency first install.
// Each file remains independently verifiable and can be resumed by its parts.
function makeBundles(files, payloads, write) {
  const dir = join(root, 'mobile', 'bundles');
  if (write) mkdirSync(dir, {recursive:true});
  const groups = new Map();
  const bundles = [];
  const flush = group => {
    const data = Buffer.concat(group.items.map(i => payloads.get(files[i].url)));
    const id = hash(data);
    if (write) {
      const path = join(dir, id + '.bin');
      if (!existsSync(path) || hash(readFileSync(path)) !== id) writeFileSync(path, data);
    }
    bundles.push({hash: id, size: data.length, items: group.items});
  };
  files.forEach((file, i) => {
    const path = file.url;
    const key = file.type === 'audio/mpeg' ? path
      : path.startsWith('/mobile/models/') ? 'models'
      : path.startsWith('/mobile/art/') ? 'art'
      : path.startsWith('/mobile/deck/') ? 'deck'
      : path.startsWith('/mobile/thumbs/') ? 'thumbs'
      : path.startsWith('/install/') ? 'installer'
      : file.parts ? 'libraries' : 'app';
    const length = payloads.get(path).length;
    let group = groups.get(key);
    if (group && group.size + length > 2800 * 1024) { flush(group); group = null; }
    if (!group) groups.set(key, group = {items: [], size: 0});
    group.items.push(i);
    group.size += length;
  });
  for (const group of groups.values()) flush(group);
  return bundles;
}

export function buildManifest(write = false) {
  const payloads = new Map();
  if (write) mkdirSync(partDir, {recursive: true});
  const prev = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')).files : [];
  const previous = new Map(prev.map(f => [f.url, f]));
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
    return describe(bytes, type, url, write, previous.get(url), payloads);
  });
  const stamp = JSON.parse(readFileSync(join(root, '__site_stamp.json'), 'utf8')).stamp;
  const total = files.reduce((n, f) => n + f.size, 0);
  const bundles = makeBundles(files, payloads, write);
  const version = hash(JSON.stringify({ stamp, files, bundles })).slice(0, 16);
  return { schema: 1, version, stamp, total, files, bundles };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = buildManifest(true);
  const pieces = manifest.files.flatMap(f => f.parts || [f]);
  console.log('Download', manifest.bundles.length, 'requests, fallback', pieces.length, 'requests, up to', pieces.reduce((n,f) => n+f.size, 0), 'bytes before HTTP compression');
  writeFileSync(index, JSON.stringify(manifest) + '\n');
  console.log('Mobile bundle', manifest.version, manifest.files.length, 'files', manifest.total, 'bytes');
}
