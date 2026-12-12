# GraphQL Lens

GraphQL Lens is a Chrome DevTools extension for capturing, explaining and safely replaying GraphQL traffic.

## What this project demonstrates

- Chrome DevTools Network API integration with Manifest V3.
- POST JSON and GET `?query=` GraphQL request support.
- Single and batched operation detection.
- Query, variables, response, HTTP status and endpoint inspection.
- Schema discovery from introspection responses.
- Query, Mutation and Subscription root explorers.
- Type relationship visualization and schema-driven suggestions.
- Passive signals for introspection, depth, aliases, batching, identifiers and privilege-related fields.
- User-triggered, bounded request replay in the inspected page session.
- A bounded introspection fallback for brittle `__schema{` filters.

The extension is designed for authorized testing and learning. Findings are signals that require manual confirmation; this is not an automatic vulnerability scanner.

## How it works

1. Open a page that uses GraphQL and open Chrome DevTools.
2. Select the **GraphQL Lens** panel.
3. Reload the page so Network events are captured.
4. Select a detected request.
5. Inspect the operation, fields, variables, response and passive findings.
6. Use **Discover schema** when an introspection response was not captured.
7. Use the schema explorer and query composer for controlled, user-triggered tests.

## Load locally

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this project folder.
4. Open a GraphQL page and press `F12`.
5. Select **GraphQL Lens** in DevTools.
6. Reload the inspected page while DevTools is open.

The extension currently needs DevTools to be open because it uses the Chrome DevTools Network API.

## Repository hygiene

Do not commit captured request/response data, session headers, cookies, tokens, private lab URLs, or screenshots containing personal information. Review `git diff` before publishing. See [SECURITY.md](SECURITY.md).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — components and data flow.
- [DEVELOPMENT.md](DEVELOPMENT.md) — local setup and testing.
- [ROADMAP.md](ROADMAP.md) — planned features.
- [STATUS.md](STATUS.md) — verified functionality and known limitations.
- [PORTFOLIO.md](PORTFOLIO.md) — GitHub and CV-ready descriptions.
- [GRAPHQL-GUIDE.md](GRAPHQL-GUIDE.md) — GraphQL and tool learning notes.

