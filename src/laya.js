// Laya's typed-choice tensor protocol, adapted from Receptron (MIT):
// https://github.com/receptron/laya/blob/6478649e723122ca24bbf5fb69ed1010023c9750/src/sequence.ts
// See public/licenses/laya-renderer.txt for the original copyright and license.

export function pythonJson(value) {
  if (value == null) return 'null';
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(', ')}]`;
  if (typeof value === 'object') return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${pythonJson(item)}`).join(', ')}}`;
  return JSON.stringify(value);
}

export function encodeLayaChoice(encode, special, state, instruction, options, maxLength = 1024, headMaxLength = 256) {
  if (options.length < 2) throw new Error('The classifier needs at least two choices.');
  const scrub = text => String(text).split('<mask>').join(' ');
  let head = encode(`choice question: ${scrub(instruction)}`);
  let choices = options.map(option => [special.mask, ...encode(` ${scrub(option)}`).slice(0, 48)]);
  const total = rows => rows.reduce((sum, row) => sum + row.length, 0);
  let budget = headMaxLength - total(choices);
  if (budget < 16) {
    const each = Math.max(4, Math.floor((headMaxLength - 16) / choices.length));
    choices = choices.map(choice => choice.slice(0, each));
    budget = headMaxLength - total(choices);
  }
  head = head.slice(0, Math.max(8, budget));
  const ids = [special.cls, ...head, special.sep];
  const markers = [];
  for (const choice of choices) { markers.push(ids.length); ids.push(...choice); }
  ids.push(special.sep);
  const text = encode(scrub(typeof state === 'string' ? state : pythonJson(state)));
  const room = maxLength - ids.length - 1;
  if (room < 1) throw new Error('The category list exceeds the classifier context. Shorten the category descriptions.');
  const truncated = text.length > room;
  ids.push(...text.slice(0, room), special.sep);
  return { ids, markers, truncated };
}

export function encodeKevChoice(encode, state, instruction, options, limit = 1024) {
  // Delimiter/pointer protocol from nico-martin/open-jev (MIT); notice bundled.
  if (options.length < 2) throw new Error('The classifier needs at least two choices.');
  const escape = text => String(text).replace(/<\|([A-Za-z0-9_]+)\|>/g, '<¦$1¦>');
  const tokens = [151659, ...encode(escape(state)), 151660, ...encode(escape(instruction))];
  const ends = [];
  for (const option of options) {
    tokens.push(151648, ...encode(escape(option)), 151649);
    ends.push(tokens.length - 1);
  }
  tokens.push(151661);
  if (tokens.length > limit) throw new Error('Tab and categories exceed the classifier token budget. Shorten descriptions.');
  return { ids: tokens, ends, truncated: false };
}

export function decisionProbabilities(logits) {
  const maximum = Math.max(...logits);
  const weights = logits.map(value => Math.exp(value - maximum));
  const sum = weights.reduce((total, value) => total + value, 0);
  if (!Number.isFinite(sum) || sum <= 0) throw new Error('The classifier returned invalid scores.');
  return weights.map(value => value / sum);
}
