// Parse both directions ("allergic to X" and "X allergy") before any tool call.
const groups = {
  shellfish:
    /\b(?:shell[ -]?fish|crustaceans?|shrimps?|prawns?|crabs?|lobsters?)\b/i,
  peanut: /\b(?:pea[ -]?nuts?|groundnuts?|moongfali)\b/i,
  tree_nut: /\b(?:tree[ _-]?nuts?|almonds?|cashews?|walnuts?|pistachios?)\b/i,
  nut: /\bnuts?\b/i,
  dairy: /\b(?:dairy|milk|lactose)\b/i,
  gluten: /\b(?:gluten|wheat|celiac|coeliac)\b/i,
  egg: /\beggs?\b/i,
  soy: /\b(?:soya?|soybeans?)\b/i,
  fish: /\bfish\b/i,
  seafood: /\bsea[ -]?food\b/i,
};
const cue =
  /allerg|intoleran|sensitive|sensitivity|anaphyla|react(?:ion|s)?\b|dangerous|unsafe|make[s]? me sick|can't (?:eat|have|tolerate)|cannot (?:eat|have|tolerate)|celiac|coeliac|stay away|off limits|bad for me|strictly avoid/i;
export function exclusions(raw) {
  const text = raw.toLowerCase().replaceAll("’", "'");
  const result = new Set();
  for (const segment of text.split(
    /[.;!?\n]|,(?=\s*(?:i |my |we |but |please |with |avoid |no ))/,
  )) {
    const signal = cue.test(segment);
    const marked = segment.match(
      /\b(?:no|without|avoid|exclude|excluding|skip|minus|hold the|free of|don't (?:want|add|include)|do not (?:add|include|want))\b(.*)/i,
    );
    let found = false;
    for (const [key, pattern] of Object.entries(groups)) {
      const match = segment.match(pattern);
      if (!match) continue;
      if (
        signal ||
        pattern.test(marked?.[1] || "") ||
        /^[ -]*(free|is a no|are a no|nahi|mat daal|bilkul nahi|is off|are off|can kill|could kill|must be avoided)/.test(
          segment.slice(match.index + match[0].length),
        )
      ) {
        result.add(key);
        found = true;
      }
    }
    if (signal && !found && !/no (known )?(food )?allerg/.test(segment))
      result.add("unidentified");
  }
  return [...result];
}
