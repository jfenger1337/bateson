#!/usr/bin/env node
// PermissionRequest: what Claude Code runs. Runs hooks/stuck.ts, from its bundle when it is built (hooks/_node.mjs).
import { runHook } from './_node.mjs';

await runHook('stuck');
