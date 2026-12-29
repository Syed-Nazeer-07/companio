/** Recognises a question about the text the user has selected, and words the task for the AI. */
const SELECTED = '(?:this|(?:the )?(?:selected|highlighted)(?: (?:text|paragraph|part|sentence|code))?|the selection|this (?:text|paragraph|part|sentence|code|word|message|error))';

const ASKS: Array<[RegExp, (language: string) => string]> = [
  [new RegExp(`^(?:explain|define) ${SELECTED}(?: to me)?(?: simply| in simple (?:words|terms|english))?$|^what does ${SELECTED} mean$`),
    () => 'Explain the selected text in plain, simple words.'],
  [new RegExp(`^(?:summari[sz]e|(?:give me )?(?:a )?summary of|tl;?dr) ${SELECTED}$|^tl;?dr$`),
    () => 'Summarise the selected text in a few short sentences.'],
  [new RegExp(`^(?:proofread|fix the (?:grammar|spelling) (?:of|in)) ${SELECTED}$`),
    () => 'Correct the spelling and grammar of the selected text. Reply with the corrected text only.'],
  [new RegExp(`^translate(?: ${SELECTED})? (?:in ?to|to|in) ([a-z]{3,15})$`),
    language => `Translate the selected text into ${language}. Reply with the translation only.`]
];

export function parseSelectionAsk(query: string): string | null {
  const plain = query.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^(?:(?:hey|hi|ok|okay) )?(?:companio|companion)(?: ?[,:-] ?| )/, '')
    .replace(/^(?:please )?(?:(?:can|could|would|will) you )?(?:please )?/, '')
    .replace(/[.!?]+$/, '').replace(/(?: for me| please)+$/, '');
  for (const [pattern, instruction] of ASKS) {
    const match = pattern.exec(plain);
    if (match) {
      const language = match[1] ? match[1][0].toUpperCase() + match[1].slice(1) : '';
      return instruction(language);
    }
  }
  return null;
}
