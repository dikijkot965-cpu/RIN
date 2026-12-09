import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const scriptStart = html.indexOf('<script>');
const scriptEnd = html.indexOf('</script>', scriptStart);
const script = html.slice(scriptStart + '<script>'.length, scriptEnd);
const submitRatingSource = script.split('\n').find(line => line.includes('async function submitRating('));
assert.ok(submitRatingSource, 'submitRating must remain a standalone inline function');

test('browser-storage feedback is saved locally and never sent to the RIN API', async () => {
  const chat = { id: 'local-chat', messages: [] };
  const calls = [];
  let saves = 0;
  const toasts = [];
  const context = {
    state: { mode: 'browser', activeId: 'local-chat', chats: [chat] },
    api: async (...args) => { calls.push(args); return {}; },
    saveLocal: () => { saves += 1; },
    toast: message => toasts.push(message)
  };
  await vm.runInNewContext(submitRatingSource + "\nsubmitRating('local-message', -1, 'Неполный ответ', 'private response text')", context);
  assert.equal(calls.length, 0);
  assert.equal(saves, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(chat.feedback)), [{
    message_id: 'local-message',
    rating: -1,
    reason: 'Неполный ответ',
    created_at: chat.feedback[0].created_at
  }]);
  assert.match(toasts.at(-1), /только в этом браузере/);
  assert.equal(JSON.stringify(chat.feedback).includes('private response text'), false);
});

test('server-storage feedback sends an explicit server scope without trusting a client excerpt', async () => {
  const calls = [];
  const context = {
    state: { mode: 'server', activeId: 'server-chat', chats: [] },
    api: async (...args) => { calls.push(args); return {}; },
    saveLocal: () => assert.fail('server feedback must not be written to browser storage'),
    toast: () => {}
  };
  await vm.runInNewContext(submitRatingSource + "\nsubmitRating('server-message', 1, null, 'untrusted client excerpt')", context);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'feedback_submit');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1])), {
    message_id: 'server-message',
    rating: 1,
    reason: null,
    conversation_id: 'server-chat',
    storage_mode: 'server'
  });
  assert.equal('response_excerpt' in calls[0][1], false);
});
