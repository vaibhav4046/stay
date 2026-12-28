import { describe, expect, it, vi } from 'vitest';
import { buildServerVoiceSystemPrompt, toolInstruction } from '@/lib/voice/agentTool';
import { mayDoAction } from '@/lib/conversation/actionGates';
import { mayStartTimer, unsupportedActionAnswer } from '@/lib/conversation/capabilities';

/** Two faults the report card showed (28 December 2026): Stay refused its own game, and did not hear a timer being asked for. */
describe('Stay’s own games are not another app', () => {
  it.each(['can we play one of those focus games?', 'play a memory game with me', 'can I play your game', 'let us play a game'])('lets "%s" through to the game', (s) => {
    expect(unsupportedActionAnswer(s)).toBeNull();
  });
  it.each(['play games on Steam', 'open the games on Discord', 'play something on YouTube'])('still says it cannot for "%s"', (s) => {
    expect(unsupportedActionAnswer(s)).toContain("can't open other apps");
  });
});

describe('asking for a timer', () => {
  it.each(['Put twenty minutes on the clock, I am washing up.', 'put 10 minutes on the clock'])('hears "%s"', (s) => {
    expect(mayStartTimer(s)).toBe(true);
  });
  it.each(['I put twenty minutes into that email', 'the clock on the wall is wrong', 'put it on the list'])('stays quiet on "%s"', (s) => {
    expect(mayStartTimer(s)).toBe(false);
  });
});

describe('the report card’s hidden buttons are offered now', () => {
  it.each([
    ['memory_show', 'What have you got stored about me?'], ['list_edit', "The laundry's done, tick it off the list."],
    ['wrap_up', "I'm finishing for the day. Can you sum up how it went?"], ['resume', 'I got pulled away for ages. Pick me back up where I left off.'],
    ['style', 'Your answers are a bit long for me. Keep them short from now on.'],
  ])('%s for "%s"', (action, say) => {
    expect(mayDoAction(action, say)).toBe(true);
  });
  it.each([
    ['list_edit', 'I ticked all the boxes on that form'], ['memory_show', 'what have you been up to'],
    ['wrap_up', 'how do you sum up a long report'], ['resume', 'I need to update my resume'], ['style', 'that was a long day'],
  ])('%s stays closed for "%s"', (action, say) => {
    expect(mayDoAction(action, say)).toBe(false);
  });
});

describe('the instruction about the app tool', () => {
  it('is the measured one unless the new one is asked for', () => {
    expect(buildServerVoiceSystemPrompt()).toContain('only when the user explicitly asks');
    vi.stubEnv('STAY_TOOL_INSTRUCTION', 'v2');
    expect(buildServerVoiceSystemPrompt()).toContain('call the tool: do not do it yourself in words');
    expect(toolInstruction().description).toContain('break a task into steps');
    vi.unstubAllEnvs();
  });
});
