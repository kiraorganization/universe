#!/usr/bin/env node
/**
 * fetch-command — pull one admin command JSON from a hosted https URL.
 *
 * The patches we apply carry hundreds of page URLs, and the only way they used to reach the
 * repo was a human pasting them into an editor. A paste that loses a character is a chapter
 * that half-exists, so the patch now travels as a file the backend hosts and this script
 * fetches it. It writes /tmp/admin-command.json and prints the sha256 and the command name,
 * so the job log records exactly what was applied.
 */
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const url = String(process.env.PATCH_URL || '').trim();
const fail = (m) => { console.error(`REFUSED: ${m}`); process.exit(3); };

if (!/^https:\/\/[^\s]+\.json$/i.test(url)) fail(`patch_url must be an https .json URL, got "${url}"`);

const response = await fetch(url);
if (!response.ok) fail(`fetch failed: HTTP ${response.status}`);
const body = Buffer.from(await response.arrayBuffer());
if (body.length > 40 * 1024 * 1024) fail(`patch is ${body.length} bytes; the limit is 40 MB`);
const sha256 = createHash('sha256').update(body).digest('hex');

let command;
try { command = JSON.parse(body.toString('utf8')); } catch (error) { fail(`patch is not valid JSON: ${error.message}`); }
if (!command || typeof command !== 'object') fail('patch is not a command object');
const name = String(command.command || '');
if (!name) fail('patch has no "command" field');

writeFileSync('/tmp/admin-command.json', JSON.stringify(command));
console.log(JSON.stringify({ patch_url: url, sha256, command: name, bytes: body.length }, null, 2));
