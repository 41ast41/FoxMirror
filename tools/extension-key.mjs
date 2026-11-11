// Gives the unpacked extension a fixed ID so the helper can trust it.
//   node tools/extension-key.mjs        print the extension ID from manifest.json
//   node tools/extension-key.mjs --new  create a new key (only if none exists)
// Only the public key is kept; an unpacked extension doesn't need the private one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const manifestPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

if (process.argv.includes('--new')) {
  if (manifest.key) {
    console.error('manifest.json already has a key. Changing it would change the extension ID.');
    process.exit(1);
  }
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  manifest.key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}

if (!manifest.key) {
  console.error('No key in manifest.json. Run with --new first.');
  process.exit(1);
}

// Chromium's ID: first 16 bytes of SHA-256(public key), each hex digit mapped 0-f -> a-p.
const hex = crypto.createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32);
console.log([...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join(''));
