const requests = [];
const requestList = document.querySelector("#requests");
const detail = document.querySelector("#detail");
const count = document.querySelector("#count");
const filter = document.querySelector("#filter");
let selectedItem = null;

function getBody(entry) {
  const request = entry.request || {};
  if (request.postData && request.postData.text) return request.postData.text;
  try {
    const url = new URL(request.url);
    return url.searchParams.get("query") || url.searchParams.get("document") || "";
  } catch { return ""; }
}

function looksLikeGraphQL(body, entry) {
  if (!body) return false;
  const request = entry.request || {};
  const headers = request.headers || [];
  const contentType = headers.find((header) => header.name.toLowerCase() === "content-type");
  const isJson = contentType && /json|graphql/i.test(contentType.value);
  const urlHint = /graphql|gql|api\//i.test(request.url || "");
  return /(?:query|mutation|subscription)\b/i.test(body) || (isJson && /\b(?:query|variables|operationName)\b/i.test(body)) || (urlHint && /[?&]query=/i.test(request.url || ""));
}

function parseRequest(entry) {
  const raw = getBody(entry);
  let payload;
  try { payload = JSON.parse(raw); } catch { payload = { query: raw }; }
  const first = Array.isArray(payload) ? payload[0] || {} : payload;
  const query = first.query || raw;
  const operationType = ((query.match(/^\s*(query|mutation|subscription)\b/i) || [])[1] || "query").toLowerCase();
  const operationName = first.operationName || ((query.match(/(?:query|mutation|subscription)\s+([\w-]+)/i) || [])[1]) || "anonymous";
  return { entry, payload, raw, query, operationName, operationType, batch: Array.isArray(payload), url: entry.request.url };
}

function responseContent(entry) {
  return new Promise((resolve) => {
    if (!entry.getContent) return resolve({ text: "", encoding: "" });
    entry.getContent((text, encoding) => resolve({ text: text || "", encoding: encoding || "" }));
  });
}

async function addEntry(entry) {
  const body = getBody(entry);
  if (!looksLikeGraphQL(body, entry)) return;
  const item = parseRequest(entry);
  item.response = await responseContent(entry);
  requests.push(item);
  renderList();
}

function filteredRequests() {
  const term = filter.value.trim().toLowerCase();
  return term ? requests.filter((item) => `${item.operationName} ${item.url} ${item.query}`.toLowerCase().includes(term)) : requests;
}

function renderList() {
  count.textContent = `${requests.length} request${requests.length === 1 ? "" : "s"}`;
  requestList.replaceChildren();
  const visible = filteredRequests();
  if (!visible.length) { requestList.innerHTML = '<div class="empty">No matching GraphQL requests.</div>'; return; }
  visible.forEach((item) => {
    const button = document.createElement("button");
    button.className = "request";
    button.innerHTML = `<span class="operation">${escapeHtml(item.operationName)} <small>${escapeHtml(item.operationType)}</small></span><span class="endpoint">${escapeHtml(item.url)}</span>`;
    button.addEventListener("click", () => {
      selectedItem = item;
      renderDetail(item, button);
    });
    requestList.appendChild(button);
  });
  const selectedIndex = selectedItem ? visible.indexOf(selectedItem) : -1;
  if (selectedIndex >= 0) {
    requestList.querySelectorAll(".request")[selectedIndex]?.classList.add("active");
  } else {
    selectedItem = visible[0] || null;
    requestList.querySelector(".request")?.click();
  }
}

function prettyResponse(item) {
  if (!item.response || !item.response.text) return "No readable response body.";
  try { return JSON.stringify(JSON.parse(item.response.text), null, 2); } catch { return item.response.text; }
}

function collectFields(query) {
  const withoutStrings = query.replace(/"(?:\\.|[^"\\])*"/g, "");
  const matches = withoutStrings.match(/\b[_A-Za-z][_0-9A-Za-z]*\b/g) || [];
  const reserved = new Set(["query", "mutation", "subscription", "on", "true", "false", "null"]);
  return [...new Set(matches.filter((field) => !reserved.has(field) && !/^[_$]/.test(field)))].slice(0, 80);
}

function analyze(item) {
  const query = item.query || "";
  const depth = Math.max(0, ...[...query].reduce((levels, char) => {
    const current = levels[levels.length - 1];
    if (char === "{") levels.push(current + 1);
    if (char === "}") levels.push(Math.max(0, current - 1));
    return levels;
  }, [0]));
  const aliases = (query.match(/^\s*[_A-Za-z][_0-9A-Za-z]*\s*:\s*[_A-Za-z][_0-9A-Za-z]*\s*(?:\{|$)/gm) || []).length;
  const fields = collectFields(query);
  const lower = query.toLowerCase();
  const signals = [];
  if (/__schema|__type/.test(query)) signals.push({ text: "Introspection query detected", type: "warn" });
  if (/\b(password|passwd|secret|token|apiKey|apikey|ssn|creditCard|authorization)\b/i.test(query)) signals.push({ text: "Potentially sensitive field requested", type: "warn" });
  if (/\b(?:id|userId|accountId|orderId|profileId)\s*:/i.test(query)) signals.push({ text: "Object identifier argument detected; compare access across sessions", type: "warn" });
  if (/\b(?:admin|isAdmin|role|permissions)\b/i.test(query)) signals.push({ text: "Privilege-related field detected", type: "warn" });
  if (depth >= 5) signals.push({ text: `Deep query nesting detected (${depth} levels)`, type: "warn" });
  if (aliases >= 5) signals.push({ text: `Many aliases detected (${aliases})`, type: "warn" });
  if (item.batch) signals.push({ text: `Batch request with ${Array.isArray(item.payload) ? item.payload.length : 0} operations`, type: "info" });
  if (!signals.length) signals.push({ text: "No obvious passive signals found", type: "info" });
  return { depth, aliases, fields, signals, operation: item.operationName, url: item.url, method: item.entry.request.method, status: item.entry.response && item.entry.response.status };
}

function getIntrospection(item) {
  try {
    const body = JSON.parse(item.response && item.response.text);
    return body && body.data && body.data.__schema ? body.data.__schema : null;
  } catch { return null; }
}

function getSchema(item) {
  return item.schema || getIntrospection(item);
}

function typeName(type) {
  if (!type) return "Unknown";
  if (type.name) return type.name;
  return `${typeName(type.ofType)}${type.kind === "NON_NULL" ? "!" : type.kind === "LIST" ? "[]" : ""}`;
}

function namedType(type) {
  if (!type) return "Unknown";
  return type.name || namedType(type.ofType);
}

function scalarFields(schema, type) {
  const found = schema.types.find((candidate) => candidate.name === namedType(type));
  return (found && found.fields ? found.fields : []).filter((field) => {
    const name = namedType(field.type);
    return !schema.types.some((candidate) => candidate.name === name && candidate.fields);
  }).slice(0, 50).map((field) => field.name);
}

function exampleValue(type) {
  const name = namedType(type);
  if (name === "Int" || name === "Float") return "1";
  if (name === "Boolean") return "false";
  if (name === "ID" || name === "String") return '""';
  return "null";
}

function queryForField(schema, field) {
  const children = scalarFields(schema, field.type);
  const args = (field.args || []).map((arg) => `${arg.name}: ${exampleValue(arg.type)}`).join(", ");
  return `query {\n  ${field.name}${args ? `(${args})` : ""}${children.length ? ` {\n    ${children.join("\n    ")}\n  }` : ""}\n}`;
}

function schemaMarkup(schema) {
  const roots = [
    ["Query", schema.queryType],
    ["Mutation", schema.mutationType],
    ["Subscription", schema.subscriptionType]
  ].filter(([, root]) => root);
    return `<div class="card"><h2>Schema explorer</h2><div class="schema-grid">${roots.map(([label, root]) => {
    const rootType = schema.types.find((type) => type.name === root.name);
    const fields = (rootType && rootType.fields ? rootType.fields : []).slice(0, 50);
    return `<div class="schema-root"><h3>${escapeHtml(label)} <span class="schema-type">${escapeHtml(root.name)}</span></h3>${fields.length ? fields.map((field, index) => `<div class="schema-field"><span>${escapeHtml(field.name)} <span class="schema-type">: ${escapeHtml(typeName(field.type))}</span></span><button data-schema-root="${label}" data-schema-index="${index}">Use in editor</button></div>`).join("") : '<div class="empty">No fields.</div>'}</div>`;
  }).join("")}</div></div>`;
}

function typeGraphMarkup(schema) {
  const composite = new Set(schema.types.filter((type) => type.fields && type.name && !type.name.startsWith("__")).map((type) => type.name));
  const relations = schema.types.filter((type) => composite.has(type.name)).map((type) => {
    const targets = [...new Set(type.fields.map((field) => typeName(field.type)).filter((name) => composite.has(name) && name !== type.name))];
    return targets.length ? `<div class="graph-row"><strong>${escapeHtml(type.name)}</strong><span>→</span><span>${targets.map(escapeHtml).join(", ")}</span></div>` : "";
  }).filter(Boolean).slice(0, 80);
  return `<div class="card"><h2>Type relationship graph</h2><div class="graph-list">${relations.length ? relations.join("") : '<div class="empty">No object relationships found.</div>'}</div></div>`;
}

function suggestionsForSchema(schema, item) {
  const root = item.operationType === "mutation" ? schema.mutationType : item.operationType === "subscription" ? schema.subscriptionType : schema.queryType;
  if (!root) return [];
  const rootType = schema.types.find((type) => type.name === root.name);
  if (!rootType || !rootType.fields) return [];
  const currentRoot = (item.query.match(/\{\s*([_A-Za-z][_0-9A-Za-z]*)/) || [])[1];
  return rootType.fields.filter((field) => field.name !== currentRoot).slice(0, 6).map((field) => ({ title: `${root.name}.${field.name}`, type: typeName(field.type), query: queryForField(schema, field) }));
}

function suggestionsMarkup(suggestions) {
  return `<div class="card"><h2>Smart suggestions</h2><div class="suggestion-list">${suggestions.length ? suggestions.map((suggestion, index) => `<div class="suggestion"><div class="suggestion-title"><span><strong>${escapeHtml(suggestion.title)}</strong> <span class="schema-type">: ${escapeHtml(suggestion.type)}</span></span><button data-suggestion-index="${index}">Use query</button></div><pre>${escapeHtml(suggestion.query)}</pre></div>`).join("") : '<div class="empty">No alternative fields found for this operation.</div>'}</div></div>`;
}

function findingsFor(item) {
  const analysis = analyze(item);
  return analysis.signals.map((signal) => ({
    title: signal.text,
    severity: signal.type === "warn" ? (/(sensitive|privilege|identifier)/i.test(signal.text) ? "medium" : "info") : "info",
    evidence: "Observed in the captured request; manual confirmation is required."
  }));
}

function findingsMarkup(item) {
  const findings = findingsFor(item);
  return `<div class="card"><h2>Findings</h2><div class="finding-list">${findings.map((finding) => `<div class="finding ${finding.severity}"><strong>${escapeHtml(finding.severity)}</strong><span>${escapeHtml(finding.title)}</span><div class="schema-type">${escapeHtml(finding.evidence)}</div></div>`).join("")}</div></div>`;
}

function checksMarkup(item) {
  if (item.operationType === "mutation") return "<div class=\"card\"><h2>Authorized checks</h2><div class=\"empty\">Active checks are disabled for mutations.</div></div>";
  return `<div class="card"><h2>Authorized checks</h2><div class="check-panel"><label for="session-a">Session A headers (JSON, optional)</label><textarea id="session-a" rows="3" placeholder='{"authorization":"Bearer ..."}'></textarea><label for="session-b">Session B headers (JSON, optional)</label><textarea id="session-b" rows="3" placeholder='{"authorization":"Bearer ..."}'></textarea><label for="idor-a">Object ID A (optional)</label><input id="idor-a" placeholder="1"><label for="idor-b">Object ID B (optional)</label><input id="idor-b" placeholder="2"><div class="check-actions"><button id="compare-sessions">Compare sessions</button><button id="check-idor">Check IDOR/BOLA</button><button id="bounded-checks">Run bounded checks</button></div><div id="check-result" class="check-result" hidden></div></div></div>`;
}

function parseHeaders(value) {
  if (!value.trim()) return {};
  const parsed = JSON.parse(value);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error("Headers must be a JSON object");
  return parsed;
}

function responseBody(result) {
  try { return JSON.parse(result.body || ""); } catch { return result.body || result.error || ""; }
}

function editorQuery(item) {
  return detail.querySelector("#query-editor")?.value || item.query || "";
}

function editorVariables(item) {
  const value = detail.querySelector("#variables-editor")?.value.trim();
  if (value) {
    const parsed = JSON.parse(value);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error("Variables must be a JSON object");
    return parsed;
  }
  return Array.isArray(item.payload) ? (item.payload[0] || {}).variables || {} : item.payload.variables || {};
}

function replaceObjectId(query, value) {
  return query.replace(/(\b(?:id|userId|accountId|orderId|profileId)\s*:\s*)(["']?)([^,\s)]+)\2/i, `$1$2${value}$2`);
}

function variablesWithObjectId(item, value) {
  const original = (() => {
    const editor = detail.querySelector("#variables-editor");
    if (editor && editor.value.trim()) {
      try { return JSON.parse(editor.value); } catch { return {}; }
    }
    return Array.isArray(item.payload) ? (item.payload[0] || {}).variables || {} : item.payload.variables || {};
  })();
  const key = Object.keys(original).find((name) => /(?:^|id$|Id$)/i.test(name));
  if (!key) return null;
  const next = { ...original };
  next[key] = /^\d+$/.test(String(value)) ? Number(value) : value;
  return next;
}

function deepSelection(schema, type, depth, visited = new Set()) {
  const name = namedType(type);
  const found = schema.types.find((candidate) => candidate.name === name);
  if (!found || !found.fields || depth <= 0 || visited.has(name)) return [];
  const nextVisited = new Set(visited).add(name);
  const scalar = found.fields.filter((field) => {
    const target = schema.types.find((candidate) => candidate.name === namedType(field.type));
    return !target || !target.fields;
  }).slice(0, 4).map((field) => field.name);
  const nested = found.fields.find((field) => {
    const target = schema.types.find((candidate) => candidate.name === namedType(field.type));
    return target && target.fields && !nextVisited.has(target.name);
  });
  if (!nested) return scalar;
  const child = deepSelection(schema, nested.type, depth - 1, nextVisited);
  return [...scalar, `${nested.name}${child.length ? ` { ${child.join(" ")} }` : ""}`];
}

function boundedDeepQuery(item) {
  const schema = getSchema(item);
  if (!schema) return null;
  const rootName = (item.query.match(/\{\s*([_A-Za-z][_0-9A-Za-z]*)/) || [])[1];
  const root = schema.queryType;
  const rootType = root && schema.types.find((candidate) => candidate.name === root.name);
  const field = rootType && rootType.fields && rootType.fields.find((candidate) => candidate.name === rootName);
  if (!field || (field.args || []).some((arg) => arg.type && arg.type.kind === "NON_NULL")) return null;
  const selection = deepSelection(schema, field.type, 3);
  return `query {\n  ${field.name}${selection.length ? ` {\n    ${selection.join("\n    ")}\n  }` : ""}\n}`;
}

function shallowEqualResponse(first, second) {
  return JSON.stringify(first) === JSON.stringify(second);
}

async function compareSessions(item, resultBox) {
  try {
    const a = parseHeaders(document.querySelector("#session-a").value);
    const b = parseHeaders(document.querySelector("#session-b").value);
    const body = JSON.stringify({ query: editorQuery(item), variables: editorVariables(item) });
    const [first, second] = await Promise.all([runPageFetch(item.url, body, a), runPageFetch(item.url, body, b)]);
    const different = !shallowEqualResponse(responseBody(first), responseBody(second));
    resultBox.hidden = false;
    resultBox.textContent = `Session comparison\nStatus A: ${first.status || "error"}\nStatus B: ${second.status || "error"}\nResponses differ: ${different}\n\nThis is a signal only; confirm authorization behavior manually.`;
  } catch (error) { resultBox.hidden = false; resultBox.textContent = `Session comparison error: ${error.message}`; }
}

async function checkIdor(item, resultBox) {
  try {
    const valueA = document.querySelector("#idor-a").value.trim();
    const valueB = document.querySelector("#idor-b").value.trim();
    if (!valueA || !valueB) throw new Error("Enter both object IDs");
    const baseQuery = editorQuery(item);
    const variablesA = variablesWithObjectId(item, valueA) || { ...editorVariables(item) };
    const variablesB = variablesWithObjectId(item, valueB) || { ...editorVariables(item) };
    const hasVariableId = Boolean(variablesWithObjectId(item, valueA) || variablesWithObjectId(item, valueB));
    const queryA = hasVariableId ? baseQuery : replaceObjectId(baseQuery, valueA);
    const queryB = hasVariableId ? baseQuery : replaceObjectId(baseQuery, valueB);
    if (queryA === queryB && !Object.keys(variablesA).length && !Object.keys(variablesB).length) throw new Error("No supported ID argument was found in the query");
    const headers = parseHeaders(document.querySelector("#session-b").value);
    const [first, second] = await Promise.all([runPageFetch(item.url, JSON.stringify({ query: queryA, variables: variablesA || {} }), headers), runPageFetch(item.url, JSON.stringify({ query: queryB, variables: variablesB || {} }), headers)]);
    resultBox.hidden = false;
    resultBox.textContent = `ID comparison\nID A: ${valueA}\nID B: ${valueB}\nStatus A: ${first.status || "error"}\nStatus B: ${second.status || "error"}\nResponses differ: ${!shallowEqualResponse(responseBody(first), responseBody(second))}\n\nThis does not prove BOLA; use only IDs/accounts you are authorized to test.`;
  } catch (error) { resultBox.hidden = false; resultBox.textContent = `IDOR/BOLA check error: ${error.message}`; }
}

async function boundedChecks(item, resultBox) {
  const query = editorQuery(item);
  const rootMatch = query.match(/\{\s*([_A-Za-z][_0-9A-Za-z]*)/);
  if (!rootMatch) { resultBox.hidden = false; resultBox.textContent = "Bounded checks: root field not found."; return; }
  const batchPayload = JSON.stringify([{ query }, { query }]);
  const results = [];
  const variables = editorVariables(item);
  results.push({ name: "single baseline", result: await runPageFetch(item.url, JSON.stringify({ query, variables })) });
  results.push({ name: "two-operation batch", result: await runPageFetch(item.url, JSON.stringify([{ query, variables }, { query, variables }])) });
  const deepQuery = boundedDeepQuery(item);
  if (deepQuery) results.push({ name: "bounded depth 3", result: await runPageFetch(item.url, JSON.stringify({ query: deepQuery, variables })) });
  resultBox.hidden = false;
  resultBox.textContent = `Bounded checks completed\nBaseline status: ${results[0].result.status || "error"}\nBatch status: ${results[1].result.status || "error"}\nBatch response received: ${Boolean(results[1].result.body)}\nDepth test: ${deepQuery ? `${results[2].result.status || "error"}` : "skipped (schema or optional arguments required)"}\n\nOnly a small bounded request set was sent; this is an observation, not a DoS test.`;
}

const introspectionQuery = `query GraphQLLensIntrospection { __schema { queryType { name } mutationType { name } subscriptionType { name } types { kind name fields(includeDeprecated: true) { name args { name type { ...GraphQLLensTypeRef } } type { ...GraphQLLensTypeRef } } inputFields { name type { ...GraphQLLensTypeRef } } } } } fragment GraphQLLensTypeRef on __Type { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } }`;

// Keep this list small and bounded. These are syntax-preserving variants for
// endpoints that block a brittle string such as "__schema{" before parsing
// the GraphQL document. They are useful for authorized testing and avoid
// turning schema discovery into an unbounded fuzzing loop.
const introspectionVariants = [
  { label: "standard introspection", query: introspectionQuery },
  { label: "newline after __schema", query: introspectionQuery.replace("__schema {", "__schema\n{") },
  { label: "indented newline after __schema", query: introspectionQuery.replace("__schema {", "__schema\n  {") }
];

function requestUrlForMethod(url, body, method) {
  if (method !== "GET") return url;
  try {
    const payload = JSON.parse(body);
    const first = Array.isArray(payload) ? payload[0] || {} : payload;
    const target = new URL(url);
    if (first.query) target.searchParams.set("query", first.query);
    if (first.operationName) target.searchParams.set("operationName", first.operationName);
    if (first.variables && Object.keys(first.variables).length) target.searchParams.set("variables", JSON.stringify(first.variables));
    return target.toString();
  } catch {
    return url;
  }
}

function runPageFetch(url, body, headers = {}, method = "POST") {
  return new Promise((resolve) => {
    const requestUrl = requestUrlForMethod(url, body, method);
    const requestOptions = method === "GET"
      ? `{method:"GET",credentials:"include",headers:${JSON.stringify(headers)}`
      : `{method:"POST",credentials:"include",headers:${JSON.stringify({"content-type":"application/json", ...headers})},body:${JSON.stringify(body)}`;
    const script = `(async()=>{try{const r=await fetch(${JSON.stringify(requestUrl)},${requestOptions}});return {status:r.status,body:await r.text()};}catch(e){return {error:String(e),name:e&&e.name};}})()`;
    chrome.devtools.inspectedWindow.eval(script, { awaitPromise: true, returnByValue: true }, (result, exceptionInfo) => {
      const readable = (value) => {
        if (typeof value === "string") return value;
        if (value && typeof value.description === "string") return value.description;
        try { return JSON.stringify(value); } catch { return String(value); }
      };
      if (exceptionInfo && exceptionInfo.isException) return resolve({ error: readable(exceptionInfo.value || exceptionInfo.description || "Page execution failed") });
      if (result && typeof result === "object") return resolve(result);
      try { resolve(JSON.parse(typeof result === "string" ? result : readable(result))); } catch { resolve({ error: readable(result || "No response") }); }
    });
  });
}

async function discoverSchema(item, button) {
  button.disabled = true;
  button.textContent = "Discovering...";
  const method = (item.entry.request && item.entry.request.method) || "POST";
  let lastError = "The endpoint did not return a readable schema";

  for (let index = 0; index < introspectionVariants.length; index += 1) {
    const variant = introspectionVariants[index];
    button.textContent = index === 0 ? "Discovering..." : `Trying ${variant.label}...`;
    const result = await runPageFetch(item.url, JSON.stringify({ query: variant.query, operationName: "GraphQLLensIntrospection" }), {}, method);
    if (result.error) {
      lastError = result.error;
      continue;
    }

    try {
      const body = JSON.parse(result.body || "{}");
      if (body.data && body.data.__schema) {
        item.schema = body.data.__schema;
        item.schemaDiscovery = { variant: variant.label, attempts: index + 1 };
        renderDetail(item, document.querySelector(".request.active") || button);
        return;
      }
      const graphqlError = body.errors && body.errors[0] && body.errors[0].message;
      if (graphqlError) lastError = graphqlError;
    } catch (error) {
      lastError = error.message;
    }
  }

  button.disabled = false;
  button.textContent = `Schema unavailable: ${lastError}`;
}

function setQueryOutput(query) {
  const output = detail.querySelector("#query-editor");
  if (output) output.value = query;
}

function renderDetail(item, button) {
  document.querySelectorAll(".request").forEach((el) => el.classList.remove("active"));
  button.classList.add("active");
  const response = item.entry.response || {};
  const payload = Array.isArray(item.payload) ? item.payload : [item.payload];
  const variables = payload.map((part) => part.variables || {}).filter((value) => Object.keys(value).length);
  const editorVariableValue = variables.length === 1 ? variables[0] : variables[0] || {};
  const analysis = analyze(item);
  const schema = getSchema(item);
  const suggestions = schema ? suggestionsForSchema(schema, item) : [];
  detail.innerHTML = `<div class="card"><div class="meta"><span>${escapeHtml(item.operationType)}</span><span>${item.batch ? `batch: ${payload.length}` : "single"}</span><span class="http-ok">HTTP ${escapeHtml(response.status || "?")}</span><span>${escapeHtml(item.url)}</span></div><button class="discover-button" id="discover-schema">Discover schema</button></div>${findingsMarkup(item)}${checksMarkup(item)}${schema ? schemaMarkup(schema) + typeGraphMarkup(schema) + suggestionsMarkup(suggestions) : ""}<div class="card"><h2>Fields (${analysis.fields.length}) · depth ${analysis.depth} · aliases ${analysis.aliases}</h2><div class="field-grid">${analysis.fields.map((field) => `<span class="field">${escapeHtml(field)}</span>`).join("")}</div></div><div class="card"><div class="generated-head"><h2>Request composer</h2><div class="generated-actions"><button class="run-button" id="run-query">Run query</button><button class="copy-button" id="copy-query">Copy query</button></div></div><label class="editor-label" for="query-editor">Query</label><textarea id="query-editor" class="query-editor" spellcheck="false">${escapeHtml(item.query)}</textarea><label class="editor-label" for="variables-editor">Variables JSON</label><textarea id="variables-editor" class="query-editor variables-editor" spellcheck="false">${escapeHtml(JSON.stringify(editorVariableValue, null, 2))}</textarea><div id="run-result" class="run-result" hidden><pre id="run-output"></pre></div></div><div class="card"><h2>Response</h2><pre>${escapeHtml(prettyResponse(item))}</pre></div>`;
  detail.querySelector("#discover-schema").addEventListener("click", (event) => discoverSchema(item, event.currentTarget));
  if (item.operationType !== "mutation") {
    detail.querySelector("#compare-sessions").addEventListener("click", () => compareSessions(item, detail.querySelector("#check-result")));
    detail.querySelector("#check-idor").addEventListener("click", () => checkIdor(item, detail.querySelector("#check-result")));
    detail.querySelector("#bounded-checks").addEventListener("click", () => boundedChecks(item, detail.querySelector("#check-result")));
  }
  detail.querySelector("#copy-query").addEventListener("click", async (event) => {
    const copyButton = event.currentTarget;
    const queryOutput = detail.querySelector("#query-editor");
    if (!queryOutput) return;
    await navigator.clipboard.writeText(queryOutput.value);
    copyButton.textContent = "Copied";
    setTimeout(() => { copyButton.textContent = "Copy query"; }, 1200);
  });
  if (schema) {
    detail.querySelectorAll("[data-schema-index]").forEach((control) => control.addEventListener("click", () => {
      const rootName = control.dataset.schemaRoot;
      const root = rootName === "Query" ? schema.queryType : rootName === "Mutation" ? schema.mutationType : schema.subscriptionType;
      const rootType = schema.types.find((type) => type.name === root.name);
      const field = rootType.fields[Number(control.dataset.schemaIndex)];
      const generated = queryForField(schema, field);
      setQueryOutput(generated);
    }));
    detail.querySelectorAll("[data-suggestion-index]").forEach((control) => control.addEventListener("click", () => {
      setQueryOutput(suggestions[Number(control.dataset.suggestionIndex)].query);
    }));
  }
  detail.querySelector("#run-query").addEventListener("click", () => {
    const queryOutput = detail.querySelector("#query-editor");
    const resultBox = detail.querySelector("#run-result");
    const output = detail.querySelector("#run-output");
    if (!queryOutput || !resultBox || !output) return;
    const query = queryOutput.value;
    resultBox.hidden = false;
    output.textContent = "Running query in the inspected page...";
    let variables;
    try { variables = editorVariables(item); } catch (error) { output.textContent = error.message; return; }
    const method = (item.entry.request && item.entry.request.method) || "POST";
    runPageFetch(item.url, JSON.stringify({ query, variables }), {}, method).then((result) => { output.textContent = JSON.stringify(result, null, 2); });
  });
}

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char])); }

filter.addEventListener("input", renderList);
document.querySelector("#clear").addEventListener("click", () => { requests.length = 0; selectedItem = null; renderList(); detail.innerHTML = '<div class="empty">Select a request from the left.</div>'; });
if (chrome.devtools && chrome.devtools.network) chrome.devtools.network.onRequestFinished.addListener(addEntry);
renderList();
