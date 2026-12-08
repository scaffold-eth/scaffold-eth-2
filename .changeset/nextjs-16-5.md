---
"create-eth": patch
---

Update the Next.js template to Next.js 16.5 and its current defaults: ESLint 10, Tailwind CSS through the `@tailwindcss/turbopack` loader instead of a PostCSS config, `next.config.ts` with `export default`, `next typegen` before the type check, pages without the Pages Router `NextPage` type, and `@types/react-dom` so imports from `react-dom` are typed. The x402 skill no longer needs its note about upgrading `next`.
