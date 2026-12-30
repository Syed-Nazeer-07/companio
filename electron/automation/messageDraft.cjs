'use strict';
// Opens a filled-in WhatsApp or email draft. Nothing here can send: each link
// only opens a compose screen, and the user presses Send.

const MAX_LINK = 2000; // Windows cuts longer links short.

/** A number WhatsApp can open directly: with its country code. */
function phoneNumber(to) {
  if (!/^\+?[\d\s()-]+$/.test(to)) return '';
  const digits = to.replace(/\D/g, '');
  return (to.startsWith('+') && digits.length >= 8) || digits.length >= 11 ? digits : '';
}

function draftLink({ channel, to = '', subject = '', body = '' }, hasApp = () => true) {
  const q = encodeURIComponent;
  const text = body.replace(/\r\n?/g, '\n').trim();
  const address = /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i.test(to) ? to : '';
  if (channel === 'whatsapp') {
    const phone = phoneNumber(to);
    return hasApp('whatsapp')
      ? `whatsapp://send?${phone ? `phone=${phone}&` : ''}text=${q(text)}`
      : `https://wa.me/${phone}?text=${q(text)}`;
  }
  if (channel === 'gmail') return `https://mail.google.com/mail/?view=cm&fs=1&to=${q(address)}&su=${q(subject)}&body=${q(text)}`;
  return `mailto:${q(address).replace('%40', '@')}?subject=${q(subject)}&body=${q(text.replace(/\n/g, '\r\n'))}`;
}

function nextMove({ channel, to = '' }) {
  if (channel === 'whatsapp') {
    return phoneNumber(to) ? 'I wrote the message in their chat. Check it and press Send.'
      : `I wrote the message in WhatsApp. Pick ${to ? `${to}’s` : 'the'} chat and press Send.`;
  }
  const missing = to && !to.includes('@') ? ` Add ${to}’s address,` : '';
  return `Your email draft is ready.${missing}${missing ? ' then check' : ' Check'} it and press Send.`;
}

async function createDraft(params, { open, hasApp }) {
  const url = draftLink(params, hasApp);
  if (url.length > MAX_LINK) return { success: false, verified: false, error: 'That message is too long to hand over. Make it shorter and ask again.' };
  try {
    await open(url);
  } catch {
    return { success: false, verified: false, error: `Windows could not open ${params.channel === 'whatsapp' ? 'WhatsApp' : 'your mail app'}.` };
  }
  return { success: true, verified: true, handoffOnly: true, verificationScope: 'windows-launch-handoff', message: nextMove(params) + ' Nothing was sent.' };
}

module.exports = { createDraft, draftLink, phoneNumber };
