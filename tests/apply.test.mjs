import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { MAX_CONCURRENT_PLAYERS, applyWithSpawner, soundLabel } from '../lib/index.js';

class FakePlayer {
  listeners = new Map();
  killed = false;
  unrefCalled = false;

  once(event, listener) {
    this.listeners.set(event, listener);
    return this;
  }

  unref() {
    this.unrefCalled = true;
    return this;
  }

  kill() {
    this.killed = true;
    this.listeners.get('exit')?.(0, null);
    return true;
  }
}

function createHarness(settings = { verbose: false }) {
  const handlers = [];
  const disposers = [];
  const tools = [];
  let settingsRegistrations = 0;

  const ctx = {
    settings: {
      register() {
        settingsRegistrations += 1;
      },
      get() {
        return settings;
      },
    },
    tools: {
      register(tool) {
        tools.push(tool);
        return () => {};
      },
    },
    effect(setup) {
      const dispose = setup();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    on(event, handler) {
      assert.equal(event, 'session/event');
      handlers.push(handler);
      return () => {};
    },
  };

  return {
    ctx,
    handlers,
    disposers,
    tools,
    settingsRegistrations: () => settingsRegistrations,
  };
}

test('soundLabel redacts custom absolute paths', () => {
  assert.equal(soundLabel('/Users/example/private/sound.aiff'), '自定义音频文件');
  assert.equal(soundLabel(' Glass '), 'Glass');
});

test('apply handles lifecycle events, filtering, debounce, concurrency, and disposal', async () => {
    const fixture = fileURLToPath(new URL('../README.md', import.meta.url));
    const harness = createHarness({
      verbose: false,
      soundCompleted: fixture,
      soundApproval: fixture,
      soundError: fixture,
      soundAborted: fixture,
    });
    const players = [];
    const spawnCalls = [];
    const spawnPlayer = (command, args, options) => {
      const player = new FakePlayer();
      players.push(player);
      spawnCalls.push({ command, args, options });
      return player;
    };

    applyWithSpawner(harness.ctx, spawnPlayer);

    assert.equal(harness.settingsRegistrations(), 1);
    assert.equal(harness.handlers.length, 1);
    assert.equal(harness.tools.length, 1);

    const emit = harness.handlers[0];
    const main = { id: 'main', header: { origin: 'user' } };
    const subagent = { id: 'child', header: { origin: 'subagent' } };

    emit(main, { type: 'approval/asked', data: { toolName: 'bash' } });
    assert.equal(spawnCalls.length, 1);
    emit(main, { type: 'approval/asked', data: { toolName: 'write' } });
    assert.equal(spawnCalls.length, 1, 'second approval is debounced before the player cap is reached');

    emit(main, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    emit(subagent, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    emit(main, { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } });
    emit(main, { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'hook' } } } });
    assert.equal(spawnCalls.length, MAX_CONCURRENT_PLAYERS);
    emit(main, { type: 'turn/end', data: { reason: { kind: 'error' } } });

    assert.equal(spawnCalls.length, MAX_CONCURRENT_PLAYERS, 'player cap prevents an additional process');
    for (const call of spawnCalls) {
      assert.equal(call.command, 'afplay');
      assert.deepEqual(call.options, { stdio: 'ignore' });
      assert.equal(call.args.at(-1), fixture);
    }
    assert.ok(players.every((player) => player.unrefCalled));

    const toolResult = await harness.tools[0].execute({ kind: 'completed' });
    assert.match(toolResult, /未播放 completed：当前音效播放器繁忙/);

    for (const dispose of harness.disposers) dispose();
    assert.ok(players.every((player) => player.killed));
});
