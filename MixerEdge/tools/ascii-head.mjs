// iCUE parses everything up to </head> as strict ASCII XML. This converts any
// non-ASCII character there into a \uXXXX escape (valid inside the JS / JSON
// expressions used by the x-icue meta tags) and checks the other head rules.
// Usage: node tools/ascii-head.mjs widget/index.html
import fs from 'node:fs';

const file = process.argv[2];
const html = fs.readFileSync(file, 'utf8');
const cut = html.indexOf('</head>');
const head = html.slice(0, cut).replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const out = head + html.slice(cut);
if (out !== html) fs.writeFileSync(file, out);

const problems = [];
if (!out.startsWith('<!DOCTYPE html>')) problems.push('DOCTYPE debe ir en mayusculas al principio');
if ([...head.matchAll(/<(meta|link)\b[^>]*>/g)].some((m) => !m[0].endsWith('/>'))) problems.push('meta/link sin cerrar con />');
if (/<head/i.test(out.slice(cut + 7))) problems.push('texto "<head" despues de </head>');
const groups = head.match(/id="x-icue-groups">([\s\S]*?)<\/script>/);
if (groups) JSON.parse(groups[1]);
console.log(problems.length ? 'PROBLEMAS: ' + problems.join('; ') : `OK (${out === html ? 'sin cambios' : 'escapes aplicados'})`);
process.exit(problems.length ? 1 : 0);
