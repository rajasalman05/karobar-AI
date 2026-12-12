import assert from 'node:assert';
import { validateRequest, buildAnthropicBody, shapeResponse, upstreamError, corsHeaders } from '../supabase/functions/ai/logic.ts';

const models = { quick: 'q-model', default: 'd-model' };
const tool = { name: 'record_entries', description: 'save', input_schema: { type: 'object', properties: {} } };
const ok = r => { assert.strictEqual(r.ok, true, JSON.stringify(r)); return r; };
const bad = (r, why) => { assert.strictEqual(r.ok, false, why + ' should be refused'); return r; };
const b64 = 'A'.repeat(400);
let n = 0;
const t = (name, fn) => { fn(); n++; };

t('plain chat with tools', () => {
  const v = ok(validateRequest({ tier: 'quick', messages: [{ role: 'user', content: 'Ali ko 500 udhaar' }], tools: [tool] }));
  assert.strictEqual(v.scan, false);
  const body = buildAnthropicBody(v, models);
  assert.strictEqual(body.model, 'q-model');
  assert.ok(body.tools.length === 1 && body.system.includes('Karobar AI'));
});
t('default tier and scans use the stronger model', () => {
  assert.strictEqual(buildAnthropicBody(ok(validateRequest({ messages: [{ role: 'user', content: 'hi' }] })), models).model, 'd-model');
  const scan = ok(validateRequest({ tier: 'quick', messages: [{ role: 'user', content: [{ type: 'text', text: 'read' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } }] }] }));
  assert.strictEqual(scan.scan, true);
  assert.strictEqual(buildAnthropicBody(scan, models).model, 'd-model');
});
t('tool round trip is accepted', () => {
  ok(validateRequest({ tools: [tool], messages: [
    { role: 'user', content: 'x' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_01', name: 'record_entries', input: { entries: [] } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01', content: 'OK' }] },
  ] }));
});
t('refuses bad input', () => {
  bad(validateRequest(null), 'null');
  bad(validateRequest({ messages: [] }), 'empty');
  bad(validateRequest({ messages: [{ role: 'assistant', content: 'x' }] }), 'assistant first');
  bad(validateRequest({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }] }), 'ends on assistant');
  bad(validateRequest({ messages: [{ role: 'system', content: 'x' }] }), 'system role');
  bad(validateRequest({ messages: [{ role: 'user', content: 'x'.repeat(40001) }] }), 'huge text');
  bad(validateRequest({ messages: Array.from({ length: 25 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x' })) }), 'too many messages');
});
t('refuses tools outside the allowlist or oversized', () => {
  bad(validateRequest({ messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'run_shell', description: 'x', input_schema: {} }] }), 'unknown tool');
  bad(validateRequest({ messages: [{ role: 'user', content: 'x' }], tools: [{ ...tool, input_schema: { big: 'x'.repeat(5000) } }] }), 'big schema');
  bad(validateRequest({ messages: [{ role: 'user', content: 'x' }], tools: Array(9).fill(tool) }), 'too many tools');
  bad(validateRequest({ messages: [
    { role: 'user', content: 'x' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'record_entries', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'ok' }] },
  ] }), 'tool blocks without tools');
  bad(validateRequest({ tools: [tool], messages: [
    { role: 'user', content: 'x' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'delete_everything', input: {} }] },
    { role: 'user', content: 'y' },
  ] }), 'tool_use with unknown name');
});
t('refuses bad images', () => {
  const img = (src) => validateRequest({ messages: [{ role: 'user', content: [{ type: 'image', source: src }] }] });
  bad(img({ type: 'url', url: 'https://evil.example/x.png' }), 'url image');
  bad(img({ type: 'base64', media_type: 'image/svg+xml', data: b64 }), 'svg');
  bad(img({ type: 'base64', media_type: 'image/png', data: '<script>' + b64 }), 'not base64');
  bad(img({ type: 'base64', media_type: 'image/png', data: 'A'.repeat(2_800_001) }), 'too big');
  bad(validateRequest({ messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: b64 } }] }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'x' }] }), 'image not in last message');
});
t('max_tokens is clamped', () => {
  assert.strictEqual(ok(validateRequest({ max_tokens: 999999, messages: [{ role: 'user', content: 'x' }] })).maxTokens, 1500);
  assert.strictEqual(ok(validateRequest({ max_tokens: 1, messages: [{ role: 'user', content: 'x' }] })).maxTokens, 200);
  assert.strictEqual(ok(validateRequest({ messages: [{ role: 'user', content: 'x' }] })).maxTokens, 1024);
});
t('response is reduced to text and tool calls', () => {
  const out = shapeResponse({ content: [{ type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'hi' }, { type: 'tool_use', id: 't1', name: 'lookup', input: { a: 1 } }], stop_reason: 'tool_use', usage: { input_tokens: 5, output_tokens: 2, cache_x: 1 }, extra: 'x' });
  assert.deepStrictEqual(out.content.map(b => b.type), ['text', 'tool_use']);
  assert.strictEqual(out.stop_reason, 'tool_use');
  assert.ok(!('extra' in out));
});
t('upstream errors never leak details', () => {
  assert.strictEqual(upstreamError(401).code, 'not_configured');
  assert.strictEqual(upstreamError(429).status, 429);
  assert.strictEqual(upstreamError(529).code, 'upstream_error');
  assert.strictEqual(upstreamError(400).code, 'upstream_error');
});
t('cors only for listed origins and localhost', () => {
  const list = 'https://karobar-ai-rho.vercel.app, https://app.example.pk';
  assert.strictEqual(corsHeaders('https://karobar-ai-rho.vercel.app', list)['Access-Control-Allow-Origin'], 'https://karobar-ai-rho.vercel.app');
  assert.strictEqual(corsHeaders('http://localhost:3000', list)['Access-Control-Allow-Origin'], 'http://localhost:3000');
  assert.strictEqual(corsHeaders('https://evil.example', list)['Access-Control-Allow-Origin'], undefined);
  assert.strictEqual(corsHeaders(null, list)['Access-Control-Allow-Origin'], undefined);
});

console.log(`edge function logic: ${n} groups passed`);
