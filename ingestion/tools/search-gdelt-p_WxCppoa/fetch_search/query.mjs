const syntaxHint = 'Use keywords, "exact phrases", or (word OR "another phrase").';

function invalidQuery(reason) {
  return Object.assign(new Error(`GDELT rejected the query: ${reason}. ${syntaxHint}`), { status: 422 });
}

function keyword(token) {
  if (/^NEAR\/\d+$/i.test(token)) {
    throw invalidQuery('write proximity as near5:"first second"');
  }
  if (/^"[\p{L}\p{N}]+"$/u.test(token)) return token.slice(1, -1);
  if (/^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+$/u.test(token)) return `"${token}"`;
  return token;
}

export function queryClauses(topic) {
  const tokens = topic.match(/(?:[^()\s"]+|"[^"]*")+|[()"]/gu) || [];
  let index = 0;

  function conjunction() {
    const clauses = [];
    while (index < tokens.length && tokens[index] !== ")" && tokens[index] !== "OR") {
      const token = tokens[index++];
      if (token === "(") {
        clauses.push(...disjunction());
        if (tokens[index++] !== ")") throw invalidQuery("unbalanced parentheses");
      } else {
        if (token === "AND" || token === '"' || token === '""') throw invalidQuery("expected a search term");
        clauses.push([keyword(token)]);
      }
      if (tokens[index] === "AND") {
        index++;
        if (index >= tokens.length || tokens[index] === ")" || tokens[index] === "OR") {
          throw invalidQuery("expected a term after AND");
        }
      }
    }
    if (!clauses.length) throw invalidQuery("expected a search term");
    return clauses;
  }

  // DOC accepts adjacent AND terms and flat OR groups. Distribute a disjunction
  // across conjunctions so repairing agent syntax keeps Boolean precedence.
  function disjunction() {
    let clauses = conjunction();
    while (tokens[index] === "OR") {
      index++;
      const other = conjunction();
      if (clauses.length * other.length > 24) throw invalidQuery("simplify the Boolean expression");
      clauses = clauses.flatMap(left => other.map(right => [...new Set([...left, ...right])]));
    }
    return clauses;
  }

  const clauses = disjunction();
  if (index !== tokens.length) throw invalidQuery("unbalanced parentheses");
  return clauses;
}

export function docQuery(topic) {
  const clauses = queryClauses(topic);
  const query = clauses.map(words => words.length === 1 ? words[0] : `(${words.join(" OR ")})`).join(" ");
  if (query.length > 800) throw invalidQuery("simplify the Boolean expression");
  return query;
}
