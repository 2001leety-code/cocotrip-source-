import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildChatInstruction, composeChatReply, loadChatEntries } from '../../api/_shared/support-chat.js';

const entries = loadChatEntries();
const source = readFileSync('api/chat.js', 'utf8') + buildChatInstruction(entries);
describe('chat identity honesty contract', () => {
  it('says it is an AI, in every language, and never claims a human reads each chat answer first', () => {
    for (const [lang, words] of [['en', 'I am an AI assistant'], ['ko', 'AI 상담 도우미'], ['ja', 'AIアシスタント'], ['zh', '我是AI助手']]) {
      const { reply } = composeChatReply({ raw: `CHECK | status=answer | lang=${lang} | page=none | entries=INFO-5`, entries, customerText: 'Are you a real person?' });
      expect(reply).toContain(words);
      expect(reply).not.toMatch(/reads and checks|하나하나 읽고/);
      expect(composeChatReply({ raw: `CHECK | status=hello | lang=${lang} | page=none | entries=none`, entries, customerText: 'hi' }).reply).toContain('AI');
    }
  });
  it('keeps no fabricated human identity or experience', () => {
    expect(source).not.toContain("You're not a chatbot");
    expect(source).not.toContain("You've been guiding foreign visitors around Korea for 10 years");
  });
});
