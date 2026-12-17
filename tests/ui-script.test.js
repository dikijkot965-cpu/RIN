import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('RIN browser application inline script parses before deployment', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start, 'application script must exist');
  const script = html.slice(start + '<script>'.length, end);
  let syntaxError = null;
  try { new vm.Script(script, { filename: 'rin-inline-app.js' }); }
  catch (error) { syntaxError = error; }
  assert.equal(syntaxError, null, syntaxError?.stack || 'inline application script has invalid syntax');
});

test('shared chat controls use requester authorization and expose explicit realtime context capture', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /chat\.analysis_available\s*===\s*true/);
  assert.match(html, /data-background-chat-id/);
  assert.match(html, /backgroundAllowed\s*=\s*\['direct',\s*'group'\]\.includes\(chat\.type\)/);
  assert.match(html, /set_background_read/);
  assert.match(html, /RIN_REFRESH_SUBSCRIPTIONS/);
  assert.match(html, /не запускает автоматический анализ/);
  assert.doesNotMatch(html, /\(all\?''\s*:\s*'disabled'\)/);
});

test('RIN keeps long server conversations navigable and version history available', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /async function deleteChat\(id\)/);
  assert.match(html, /async function editMessage\(id,role,current\)/);
  assert.match(html, /async function showMessageVersions\(id\)/);
  assert.match(html, /async function restoreMessageVersion\(id,version\)/);
  assert.match(html, /function updateJumpButton\(\)/);
  assert.match(html, /chat\.messages\.slice\(-32\)/);
  assert.match(html, /const chatId=state\.activeId/);
  assert.match(html, /if\(state\.activeId===chatId\)state\.messages=chat\.messages/);
  assert.match(html, /state\.scrollToBottomOnRender=true/);
  assert.match(html, /const stickToBottom=state\.scrollToBottomOnRender\|\|sc\.scrollHeight-sc\.scrollTop-sc\.clientHeight<180/);
  assert.match(html, /if\(stickToBottom\)sc\.scrollTop=sc\.scrollHeight/);
  assert.match(html, /async function loadOlderMessages\(\)/);
  assert.match(html, /state\.hasOlderMessages=result\.has_more===true/);
  assert.match(html, /scrollTop=oldTop\+\(sc\.scrollHeight-oldHeight\)/);
  assert.match(html, /scrollTop<100\)void loadOlderMessages\(\)/);
});

test('shared chat access uses a clear permission hierarchy and searchable responsive cards', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /rin-access-stats/);
  assert.match(html, /rinAccessSearch/);
  assert.match(html, /rinAccessFilter/);
  assert.match(html, /data-access-card/);
  assert.match(html, /Чтение переписки/);
  assert.match(html, /Фоновый контекст/);
  assert.match(html, /data-chat-id/);
  assert.match(html, /data-background-chat-id/);
  assert.match(html, /Фоновый режим сохраняет новые сообщения, но не запускает автоматический анализ/);
  assert.match(html, /RIN_REFRESH_SUBSCRIPTIONS/);
});
