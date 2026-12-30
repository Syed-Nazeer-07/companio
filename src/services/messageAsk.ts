// "message Mom on WhatsApp saying …" and "email priya@example.com about …".
// Both only ever fill in a draft; the user sends it.

export interface MessageAsk {
  channel: 'whatsapp' | 'email' | 'gmail';
  to: string;
  subject: string;
  /** The user's own words, used exactly. */
  body: string;
  /** What to write about, when the user wants it written for them. */
  topic: string;
}

const SAY = '(?:saying(?: that)?|that says?|which says|to say|and say(?: that)?|with (?:the )?(?:message|text)|that|:)';
const WRITE = '(?:asking|telling (?:them|him|her)|to ask|to tell (?:them|him|her)|requesting|wishing|thanking|inviting|apologi[sz]ing|regarding|about)';
const TO = '(?<to>[^:]{1,60}?)';
const REST = `(?:(?:\\s*(?<say>${SAY})|\\s+(?<write>${WRITE}))[\\s:,]+(?<words>[\\s\\S]{1,1200}))`;
const DRAFT = '(?:(?<verb>draft|write|compose|prepare|create|type|send|start)\\s+)';
const A = '(?:(?:a|an)\\s+)?(?:new\\s+|quick\\s+)?';
const APP = '(?:whats\\s?app)';
const MAIL = '(?<mail>e-?mail|mail|gmail)';

const WHATSAPP = [
  `(?:message|text|tell|ping)\\s+${TO}\\s+(?:on|in|using|via|through)\\s+${APP}${REST}`,
  `${APP}\\s+(?:message\\s+)?(?:to\\s+)?${TO}${REST}`,
  `${DRAFT}${A}${APP}(?:\\s+message)?\\s+(?:to|for)\\s+${TO}${REST}`,
  `${DRAFT}${A}message\\s+(?:to|for)\\s+${TO}\\s+(?:on|in|using|via)\\s+${APP}${REST}`,
  `send\\s+${TO}\\s+${A}(?:${APP}(?:\\s+message)?|message\\s+on\\s+${APP})${REST}`
];
const EMAIL = [
  `${DRAFT}${A}${MAIL}\\s+(?:to|for)\\s+${TO}(?:\\s+(?:on|in|using|with)\\s+(?<via>gmail|outlook))?${REST}?`,
  `send\\s+${TO}\\s+${A}${MAIL}${REST}`,
  `${MAIL}\\s+${TO}(?:\\s+(?:on|in|using|with)\\s+(?<via>gmail|outlook))?${REST}`
];

const tidy = (text: string) => text.trim().replace(/^(["“'])([\s\S]*)\1$|^“([\s\S]*)”$/, '$2$3').trim();

export function parseMessageAsk(query: string): MessageAsk | null {
  const text = query.trim()
    .replace(/^(?:(?:hey|hi|ok|okay)\s+)?(?:companio|companion)(?:\s*[,:\-]\s*|\s+)(?=\S)/i, '')
    .replace(/^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, '');
  for (const [patterns, app] of [[WHATSAPP, 'whatsapp'], [EMAIL, 'email']] as const) {
    for (const pattern of patterns) {
      const found = new RegExp(`^${pattern}$`, 'i').exec(text);
      if (!found) continue;
      const groups = found.groups || {};
      const to = (groups.to || '').trim();
      let words = tidy(groups.words || '');
      // A bare "send an email to my manager" says nothing to write, so it is not a draft.
      if (!words && (!groups.verb || /^(?:send|type)$/i.test(groups.verb))) continue;
      const channel = app === 'whatsapp' ? 'whatsapp' : /gmail/i.test(`${groups.mail} ${groups.via}`) ? 'gmail' : 'email';
      let subject = '';
      let writing = !!groups.write;
      // "about the meeting saying I'll be late" gives both a subject and the words.
      const both = /^about$/i.test(groups.write || '') ? new RegExp(`^([\\s\\S]+?)\\s+${SAY.replace('|that|:', '|:')}[\\s:,]+([\\s\\S]+)$`, 'i').exec(words) : null;
      if (both) { subject = both[1]; words = tidy(both[2]); writing = false; }
      const topic = writing ? `${groups.write} ${words}` : '';
      return { channel, to: to.replace(/^(?:my\s+)/i, ''), subject, body: writing ? '' : words, topic };
    }
  }
  return null;
}
