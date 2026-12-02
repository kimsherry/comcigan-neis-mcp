import assert from 'node:assert/strict';
import test from 'node:test';
import { createMcpServer } from '../dist/server.js';

test('createMcpServer initializes without duplicate tool registrations', () => {
  const server = createMcpServer();
  assert.ok(server);
});
