// Match preferences before planning. Normalize spaces, common contractions and
// Indian number grouping without changing the user's original chat message.
function normalize(raw) {
  return raw.toLowerCase().replaceAll("’", "'").replace(/\s+/g, " ").trim();
}

const groups = {
  shellfish:
    /\b(?:shellfish|crustaceans?|shrimps?|prawns?|crabs?|lobsters?|jhinga)\b/,
  peanut: /\b(?:peanuts?|groundnuts?|moongfali|mungfali|moongphali)\b/,
  tree_nut:
    /\b(?:tree_nut|almonds?|cashews?|walnuts?|pistachios?|badam|kaju)\b/,
  nut: /\bnuts?\b/,
  dairy: /\b(?:dairy|milk|lactose|doodh|dudh)\b/,
  gluten: /\b(?:gluten|wheat|celiac|coeliac|gehun)\b/,
  egg: /\b(?:eggs?|anda|ande)\b/,
  soy: /\b(?:soya?|soybeans?)\b/,
  fish: /\b(?:fish|machhli|machli)\b/,
  seafood: /\bsea[ -]?food\b/,
};
const allergyCues = [
  /\b(?:throw up|vomit(?:ing)?|anaphylaxis|(?:do not|don't|never) tolerate|must avoid|makes? me ill|breakout|upsets? my stomach)\b/,
  /\b(?:allerg|intoleran|sensitive|sensitivity|anaphyla|react(?:ion|s)?\b|celiac|coeliac)/,
  /\b(?:dangerous|unsafe|stay away|off[ -]limits|bad for me|steer clear|not safe|forbidden|strictly avoid)\b/,
  /\b(?:can't|cannot|can not|must not|mustn't|unable to) (?:eat|have|tolerate|handle|consume|touch|do|risk|take)\b/,
  /\b(?:make[s]? me sick|doesn't agree|don't agree|hives?|rash(?:es)?|break out|swelling|swell up|itch(?:y|ing)?|wheez(?:e|ing))\b/,
  /\b(?:throat|airways?) (?:(?:to|is|feels|gets|starts to) )?(?:close[sd]?|closing|swell[s]?|swelling|tighten[s]?|tight|constrict[s]?)\b|\b(?:trouble breathing|difficulty breathing|can't breathe|cannot breathe|shortness of breath)\b/,
  /\b(?:suit nahi karta|se dikkat|se problem|se parhez|nahi kha sakta|nahi kha sakti)\b/,
];
const exclusionPrefix =
  /\b(?:anything but|everything except|free from|never include|never add|keep out|no(?! more than)|without|avoid|exclude|excluding|leave out|not allowed|skip|minus|hold the|free of|(?:don't|do not) (?:want|add|include|eat))\b(.*)/;
const exclusionSuffix =
  /^[ -]*(?:free|(?:is|are) (?:a |an )?(?:big |absolute |strict |hard )?no|nahin?|nhi|mat daal|mat dal|bilkul nahin?|is off|are off|can kill|could kill|must be avoided)\b/;
export function exclusions(raw) {
  const text = normalize(raw.replaceAll("\n", ";"))
    .replace(/\bshell[ -]fish\b/g, "shellfish")
    .replace(/\btree[ _-]nuts?\b/g, "tree_nut")
    .replace(/\bpea[ -]nuts?\b/g, "peanut");
  const result = new Set();
  for (const segment of text.split(
    /[.;!?]|,(?=\s*(?:i |my |we |but |please |with |avoid |no ))/,
  )) {
    const signal = allergyCues.some((cue) => cue.test(segment));
    const marked = segment.match(exclusionPrefix);
    // Known exclusions must not conceal another allergen that the dataset cannot verify.
    if (
      (signal || marked || /[ -]free\b/.test(segment)) &&
      /\b(?:sesame|til|mustard|celery|lupin|sulphites?|sulfites?|kiwi|buckwheat|chickpeas?|strawberr(?:y|ies)|mushrooms?|corn|coconut)\b/.test(
        segment,
      )
    )
      result.add("unidentified");
    let found = false;
    for (const [key, pattern] of Object.entries(groups)) {
      const match = segment.match(pattern);
      if (!match) continue;
      if (
        signal ||
        pattern.test(marked?.[1] || "") ||
        exclusionSuffix.test(segment.slice(match.index + match[0].length))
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

// An explicit ceiling belongs to the cart. The saved profile budget is a default.
const timeOrCount =
  /^(?:min|hour|hr|people|person|serving|portion|guest|plate|item|dish|friend|log\b|ghant)/;
const ceilingPrefix = [
  /\b(?:nothing (?:over|above|more than)|(?:do not|don't|never|can't|cannot) go above|(?:only )?want to spend|keep (?:it|the total) (?:within|at)|can afford|should(?:n't| not) exceed)$/,
  /\b(?:no more than|not more than|at most|up to|upto|within|keep it at)$/,
  /\b(?:budget|limit|cap|max(?:imum)?)(?: (?:of|is|to|at|for|only|should be|set to))?$/,
  /\b(?:don't|do not|never|not to|can't|cannot) (?:go over|exceed|spend over|spend more than)$/,
  /\b(?:i|we)(?:'ve)? (?:(?:only|just) (?:have|got|have got|can spend)|(?:have|got) (?:only|just)|can (?:only|just) (?:spend|afford))$/,
  /\bmere paas (?:sirf|bas)$/,
];
export function priceLimit(raw) {
  const text = normalize(raw).replace(/(\d),(?=\d{3}\b)/g, "$1");
  const values = [];
  for (const m of text.matchAll(/\d+/g)) {
    const left = text.slice(0, m.index).trim();
    const right = text.slice(m.index + m[0].length).trim();
    const before = left
      .replace(/(?:inr|rs\.?|₹)$/, "")
      .trim()
      .replace(/[:=]$/, "")
      .trim();
    const after = right.replace(/^(?:rs\.?|rupees?|rupaye|rupe|inr)\s*/, "");
    const currency = left !== before || right !== after;
    if (!currency && timeOrCount.test(right)) continue;
    if (
      /\b(?:under|below|less than)$/.test(before) ||
      /^se kam\b/.test(after)
    ) {
      values.push(+m[0] - 1);
    } else if (
      ceilingPrefix.some((rule) => rule.test(before)) ||
      /^(?:is (?:my |the )?(?:limit|cap|budget|maximum)|max(?:imum)?|or less|tops|tak|(?:ka )?budget|limit|cap|or below|ke andar|se zyada nahin?|or lower|is all i (?:have|can afford))\b/.test(
        after,
      ) ||
      (currency &&
        (/\b(?:only|just|sirf|bas|for)$/.test(before) || /^only\b/.test(after)))
    )
      values.push(+m[0]);
  }
  if (values.length) return Math.max(0, Math.min(100000, ...values));
}

export function dietRequest(raw) {
  const t = normalize(raw).replace(/\bnon[ -]?veg(?:etarian)?\b/g, "nonveg");
  if (/\bjain\b/.test(t)) return "jain";
  // Check "no non-veg" before discarding the non-veg token.
  if (
    /\b(?:no|not|without|avoid|exclude|skip|(?:don't|do not|can't|cannot|never) (?:eat|want|have|include)) (?:any |anything |any more )?(?:nonveg|meat)\b/.test(
      t,
    ) ||
    /\b(?:nonveg|meat) (?:bilkul )?(?:nahin?|nhi|mat dena)\b/.test(t) ||
    /\b(?:veg(?:etarian)?|shakahari|shaakahari|meatless|meat[ -]free)\b/.test(
      t.replace(/\b(?:not|no) (?:a )?veg(?:etarian)?\b/g, ""),
    )
  )
    return "veg";
  if (/\beggetarian\b/.test(t)) return "eggetarian";
}

export function stricterDiet(a, b) {
  const levels = ["nonveg", "eggetarian", "veg", "jain"];
  return levels[Math.max(levels.indexOf(a), levels.indexOf(b))];
}

// Preferences about sweetness are not medical exclusions. Keep them local
// to this order and ignore restaurant names such as Sweet Corner 85.
export function dessertPreference(raw) {
  const t = normalize(raw)
    .replace(
      /\bsweet (?:corner|point|junction|express|kitchen|house|co|cafe|darbar|hub|corn|potato)\b/g,
      "",
    )
    .replace(
      /\b(?:desserts?|sweets?|mithai|mitha|meetha|meethi|mithi)\b/g,
      "dessert",
    );
  if (
    /\b(?:no|not|nothing|without|avoid|skip|exclude|never|don't want|do not want|don't like|do not like|instead of|rather than) (?:a |any |more |something |anything |too |some |any more |another |the )?dessert\b/.test(
      t,
    ) ||
    /\bdessert (?:bilkul )?(?:nahin?|nhi|mat dena|mat do)\b/.test(t) ||
    (/\bsavou?ry\b/.test(t) && !/\bnot savou?ry\b/.test(t))
  )
    return "exclude";
  if (/\bdessert\b/.test(t)) return "only";
}

export function etaLimit(raw) {
  const t = normalize(raw)
    .replace(
      /\bhalf[ -](?:an? )?(?:hour|hr)\b|\ba{1,2}dh[ae] ghant[ae]\b|(?:½|1\/2)\s*(?:hour|hr)\b/g,
      "30 min",
    )
    .replace(/\bquarter (?:of )?(?:an? )?(?:hour|hr)\b/g, "15 min")
    .replace(/\b(?:one|an?) (hour|hr)\b/g, "1 hr")
    .replace(/\bthirty (?:minutes?|mins?)\b/g, "30 min");
  const minutes = [];
  for (const m of t.matchAll(
    /\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)(?:\s*(?:and )?(\d+)\s*(?:minutes?|mins?))?\b|\b(\d+)\s*(?:minutes?|mins?|minuts?)\b/g,
  )) {
    minutes.push(
      m[3] ? Number(m[3]) : Math.floor(Number(m[1]) * 60) + Number(m[2] ?? 0),
    );
  }
  if (minutes.length) return Math.min(...minutes);
}
