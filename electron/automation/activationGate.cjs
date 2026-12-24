'use strict';

// Coalesce wake requests before the renderer has hydrated its saved state.
// A dashboard draft is transient text only and is never an executable action.
function createActivationGate(deliver) {
  if (typeof deliver !== 'function') throw Error('Activation delivery callback required.');
  let ready = false;
  let pending = false;
  let draft;
  return {
    reset() { ready = false; pending = false; draft = undefined; },
    isReady() { return ready; },
    activate(value) {
      if (ready) deliver(value);
      else {
        pending = true;
        if (typeof value === 'string') draft = value;
      }
    },
    markReady() {
      ready = true;
      if (pending) {
        const value = draft;
        pending = false;
        draft = undefined;
        deliver(value);
      }
    }
  };
}

function validAssistantDraft(value) {
  return typeof value === 'string' && value.length <= 4000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

module.exports = { createActivationGate, validAssistantDraft };
