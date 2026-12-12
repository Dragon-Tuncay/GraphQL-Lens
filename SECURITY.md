# Security and responsible use

GraphQL Lens is an authorized testing and learning tool. Use it only against applications, accounts and lab instances where you have explicit permission.

The extension can replay requests with the inspected page's session and includes user-triggered checks. It does not guarantee that a finding is a vulnerability. Confirm authorization behavior manually and avoid destructive mutations on real systems.

Do not commit:

- cookies, authorization headers, bearer tokens or API keys;
- real customer data or private GraphQL responses;
- screenshots containing personal information;
- local machine paths or browser profiles;
- private lab URLs if they identify an active instance.

If you discover a security issue in this project, do not publish sensitive details in a public issue. Contact the maintainer privately first.
