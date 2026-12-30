#!/usr/bin/env node
// PermissionRequest, async. Claude Code is about to ask you something in the terminal: whether a tool may run, a
// question of the agent's own (AskUserQuestion), a plan to approve. What it is about is written in the session's
// record, so bateson can say which agent is stuck and on what, for as long as Claude Code itself says that session is
// waiting (lib/store.ts stuck). It answers nothing and prints nothing, and Claude Code does not wait for it, so the
// prompt in the terminal is the same with it or without.
import { noteAsk, readConfig } from '../lib/store.ts';
import { askOfTool } from '../lib/stuck.ts';
import { input, guard } from './_io.ts';

guard(() => {
  const hook = input();
  if (!readConfig().terminalWaits) process.exit(0);
  noteAsk(hook.session_id, hook.cwd, askOfTool(hook.tool_name, hook.tool_given, hook.cwd), hook.transcript_path);
});
