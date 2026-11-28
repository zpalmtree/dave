// One-off: draws OALGO pointing at the camera with gpt-image edits.
// usage: node gen.mjs <reference.png> <out.png> "<prompt>"
import fs from 'node:fs';
import { config } from '../../lib/Config.js';
const [ref, out, prompt] = process.argv.slice(2);
const form = new FormData();
form.append('model', 'gpt-image-2.5-sunburst');
form.append('prompt', prompt);
form.append('size', '1024x1024');
form.append('quality', 'high');
form.append('output_format', 'png');
form.append('moderation', 'low');
form.append('image[]', new Blob([fs.readFileSync(ref)], { type: 'image/png' }), 'ref.png');
const res = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { authorization: `Bearer ${config.openaiApiKey}` }, body: form });
const body = await res.json();
if (!res.ok) { console.error(JSON.stringify(body.error)); process.exit(1); }
fs.writeFileSync(out, Buffer.from(body.data[0].b64_json, 'base64'));
console.log('wrote', out, JSON.stringify(body.usage));
