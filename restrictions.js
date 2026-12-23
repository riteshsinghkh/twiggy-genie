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
  /allerg|intoleran|sensitive|sensitivity|anaphyla|react(?:ion|s)?\b|dangerous|unsafe|make[s]? me sick|can't (?:eat|have|tolerate)|cannot (?:eat|have|tolerate)|celiac|coeliac|stay away|off limits|bad for me|strictly avoid|\bhives?\b|\brash(?:es)?\b|break out|swelling|swell up|\bitch(?:y|ing)?\b|throat closes|trouble breathing|steer clear|can't handle|must not eat|cannot tolerate|can't consume|can't touch|can't do|can't risk|doesn't agree|don't agree|not safe|off[ -]limits|forbidden/i;
export function exclusions(raw) {
  const text = raw
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\bshell[ -]fish\b/g, "shellfish")
    .replace(/\btree[ _-]nuts?\b/g, "tree_nut")
    .replace(/\bpea[ -]nuts?\b/g, "peanut");
  const result = new Set();
  for (const segment of text.split(
    /[.;!?\n]|,(?=\s*(?:i |my |we |but |please |with |avoid |no ))/,
  )) {
    const signal = cue.test(segment);
    const marked = segment.match(
      /\b(?:no(?! more than)|without|avoid|exclude|excluding|leave out|not allowed|strictly no|skip|minus|hold the|free of|don't (?:want|add|include)|do not (?:add|include|want))\b(.*)/i,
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

// A requested ceiling belongs to this cart. The profile budget is only a default.
export function priceLimit(raw) {
  const text = raw
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/(\d),(?=\d{3}\b)/g, "$1");
  const values = [];
  const prefix =
    /\b(no more than|not more than|at most|up to|upto|within|under|below|less than|budget|limit|cap|max(?:imum)?|(?:don't|do not|never|not to) (?:go over|exceed|spend over|spend more than)|keep it at)\b(?:\s+(?:of|is|to|at|for|around|only|about|be|should be|set to))*\s*[:=]?\s*(?:inr|rs\.?|₹)?\s*(\d+)(?!\d|\s*(?:min|hour|hr|people|persons?|servings?|portions?))/g;
  for (const m of text.matchAll(prefix))
    values.push(+m[2] - Number(["under", "below", "less than"].includes(m[1])));
  for (const m of text.matchAll(
    /\b(\d+)\s*(?:rs\.?|rupees|inr)?\s*(?:max(?:imum)?|or less|tops|tak|budget|limit|cap|se kam|or below|or lower)\b/g,
  ))
    values.push(+m[1] - Number(m[0].endsWith("se kam")));
  if (values.length) return Math.max(0, Math.min(100000, ...values));
}

export function dietRequest(raw) {
  const t = raw
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\bnon[ -]?veg(?:etarian)?\b/g, "");
  if (/\bjain\b/.test(t)) return "jain";
  if (
    /\b(?:veg(?:etarian)?|shakahari|meatless|meat[ -]free|no meat|without meat|don't eat meat)\b/.test(
      t,
    )
  )
    return "veg";
  if (/\beggetarian\b/.test(t)) return "eggetarian";
}
export function stricterDiet(a, b) {
  const levels = ["nonveg", "eggetarian", "veg", "jain"];
  return levels[Math.max(levels.indexOf(a), levels.indexOf(b))];
}
